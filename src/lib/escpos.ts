import type { Customer, Invoice, InvoiceItem, Payment, ShopSettings, StatementEntry } from '../shared/types.ts';
import {
  fmtDate,
  formatInrNumber,
  formatInvoiceQty,
  formatUnitRate,
  padReceiptLine,
  productLineLabel,
  txDateTime,
} from '../shared/formatters.ts';

// Minimal Web Bluetooth / Web Serial typings (not always present in standard DOM lib).
interface BleCharacteristic {
  properties: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

interface BleService {
  getCharacteristics: () => Promise<BleCharacteristic[]>;
}

interface BleGattServer {
  connected: boolean;
  connect: () => Promise<BleGattServer>;
  disconnect: () => void;
  getPrimaryServices: () => Promise<BleService[]>;
  getPrimaryService: (uuid: string | number) => Promise<BleService>;
}

interface BleDevice {
  name?: string;
  gatt?: BleGattServer;
  addEventListener: (event: string, listener: () => void) => void;
}

interface SerialPortLike {
  readable: unknown;
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
}

interface PrinterApis {
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices?: boolean;
      optionalServices?: (string | number)[];
    }) => Promise<BleDevice>;
  };
  serial?: {
    requestPort: () => Promise<SerialPortLike>;
  };
}

function getPrinterApis(): PrinterApis {
  return navigator as unknown as PrinterApis;
}

// Common GATT service UUIDs used by 58mm Bluetooth thermal printers (Xprinter, Goojprt, MPT-II, POS-58, RPP02N, etc.).
const THERMAL_SERVICE_UUIDS: (string | number)[] = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae00-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

const LINE_WIDTH = 32;

let cachedBleDevice: BleDevice | null = null;
let cachedBleChar: BleCharacteristic | null = null;
let cachedSerialPort: SerialPortLike | null = null;

export function isBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(getPrinterApis().bluetooth);
}

export function isSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(getPrinterApis().serial);
}

export function getConnectedBluetoothName(): string | null {
  if (cachedBleDevice?.gatt?.connected && cachedBleChar) {
    return cachedBleDevice.name || 'Bluetooth Printer';
  }
  return null;
}

export function disconnectBluetoothPrinter(): void {
  try {
    if (cachedBleDevice?.gatt?.connected) {
      cachedBleDevice.gatt.disconnect();
    }
  } catch {
    // ignore disconnect errors
  }
  cachedBleDevice = null;
  cachedBleChar = null;
}

function toAscii(text: string | number | null | undefined): string {
  return String(text ?? '')
    .replace(/₹/g, 'Rs.')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[•·]/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E]/g, '');
}

function wrapLine(text: string, width = LINE_WIDTH): string[] {
  const clean = toAscii(text).trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (word.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += width) {
        lines.push(word.slice(i, i + width));
      }
      continue;
    }
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function encodeText(str: string): number[] {
  const clean = str.replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    out.push(clean.charCodeAt(i));
  }
  return out;
}

function pushLine(buf: number[], text = ''): void {
  buf.push(...encodeText(toAscii(text)), 0x0a);
}

/** Loads an image and converts it to ESC/POS GS v 0 1-bit monochrome raster bytes. */
async function imageToEscPosRaster(
  src: string,
  maxWidth: number,
  maxHeight: number,
  threshold: number,
  smooth = true
): Promise<number[] | null> {
  const trimmed = (src || '').trim();
  if (!trimmed) return null;

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    if (!/^data:/i.test(trimmed)) {
      el.crossOrigin = 'anonymous';
    }
    const timer = window.setTimeout(() => resolve(null), 5000);
    el.onload = () => {
      window.clearTimeout(timer);
      resolve(el);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    el.src = trimmed;
  });

  if (!img || !img.naturalWidth || !img.naturalHeight) return null;

  try {
    const ratio = img.naturalWidth / img.naturalHeight;
    let w = maxWidth;
    let h = Math.round(w / ratio);
    if (h > maxHeight) {
      h = maxHeight;
      w = Math.round(h * ratio);
    }
    // Round width up to multiple of 8 pixels for byte alignment (max 384 dots on 58mm).
    const alignedW = Math.min(384, Math.max(8, Math.ceil(w / 8) * 8));
    const drawW = Math.min(alignedW, Math.max(8, Math.round(w)));
    const drawH = Math.max(8, h);
    const offsetX = Math.floor((alignedW - drawW) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = alignedW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Fill pure white first so transparent PNG logos never print as black boxes.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, alignedW, drawH);
    ctx.imageSmoothingEnabled = smooth;
    ctx.drawImage(img, offsetX, 0, drawW, drawH);

    const data = ctx.getImageData(0, 0, alignedW, drawH).data;
    const widthBytes = alignedW / 8;
    const raster: number[] = [
      0x1d,
      0x76,
      0x30,
      0x00,
      widthBytes & 0xff,
      (widthBytes >> 8) & 0xff,
      drawH & 0xff,
      (drawH >> 8) & 0xff,
    ];

    for (let y = 0; y < drawH; y++) {
      for (let bx = 0; bx < widthBytes; bx++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = bx * 8 + bit;
          const idx = (y * alignedW + x) * 4;
          const alpha = data[idx + 3];
          const lum =
            alpha < 128
              ? 255
              : 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          if (lum < threshold) {
            byte |= 1 << (7 - bit);
          }
        }
        raster.push(byte);
      }
    }

    return raster;
  } catch {
    return null;
  }
}

/** Builds raw ESC/POS bytes (32 columns) with shop logo bitmap, formatted bill, and UPI QR bitmap. */
export async function buildEscPosInvoiceBytes(
  settings: ShopSettings,
  inv: Invoice,
  items: InvoiceItem[],
  cust: Customer | null,
  qrDataUrl?: string
): Promise<Uint8Array> {
  const buf: number[] = [];
  const dash = '-'.repeat(LINE_WIDTH);
  const dateLabel = txDateTime(inv as unknown as Record<string, unknown>, 'invoice_date');

  // Initialize printer
  buf.push(0x1b, 0x40);
  // Standard Font A
  buf.push(0x1b, 0x4d, 0x00);

  // Shop logo (centered monochrome bitmap)
  if (settings.logo && settings.logo.trim()) {
    const logoRaster = await imageToEscPosRaster(settings.logo, 208, 120, 175, true);
    if (logoRaster) {
      buf.push(0x1b, 0x61, 0x01); // center
      buf.push(...logoRaster);
      buf.push(0x0a);
    }
  }

  // Shop header (centered)
  buf.push(0x1b, 0x61, 0x01);
  buf.push(0x1b, 0x45, 0x01); // bold on
  const shopName = toAscii(settings.shop_name);
  if (shopName.length <= 16) {
    buf.push(0x1d, 0x21, 0x11); // double width + height
    pushLine(buf, shopName);
  } else {
    buf.push(0x1d, 0x21, 0x01); // double height only
    for (const ln of wrapLine(shopName, LINE_WIDTH)) pushLine(buf, ln);
  }
  buf.push(0x1d, 0x21, 0x00); // normal size
  buf.push(0x1b, 0x45, 0x00); // bold off

  if (settings.owner_name) {
    for (const ln of wrapLine(settings.owner_name)) pushLine(buf, ln);
  }
  if (settings.address) {
    for (const ln of wrapLine(settings.address)) pushLine(buf, ln);
  }
  if (settings.phone) pushLine(buf, `Ph: ${settings.phone}`);
  if (settings.license) pushLine(buf, `Lic: ${settings.license}`);

  // Left align for bill body
  buf.push(0x1b, 0x61, 0x00);
  pushLine(buf, dash);

  pushLine(buf, padReceiptLine('Invoice:', toAscii(inv.invoice_no), LINE_WIDTH));
  pushLine(buf, padReceiptLine('Date:', toAscii(dateLabel), LINE_WIDTH));
  const custName = toAscii(cust?.name || 'Walk-in');
  if (custName.length <= 21) {
    pushLine(buf, padReceiptLine('Customer:', custName, LINE_WIDTH));
  } else {
    pushLine(buf, 'Customer:');
    for (const ln of wrapLine(custName)) pushLine(buf, ln);
  }
  if (cust?.phone) pushLine(buf, padReceiptLine('Phone:', toAscii(cust.phone), LINE_WIDTH));

  pushLine(buf, dash);
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, padReceiptLine('Item', 'Qty   Amt', LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x00);
  pushLine(buf, dash);

  if (items.length === 0) {
    for (const ln of wrapLine(inv.notes || 'Balance adjustment entry')) pushLine(buf, ln);
  } else {
    for (const it of items) {
      for (const ln of wrapLine(productLineLabel(it))) pushLine(buf, ln);
      const qtyPart = `${toAscii(formatInvoiceQty(it.qty, it.unit))} x ${formatUnitRate(it.price)}`;
      const amtPart = Number(it.total).toFixed(2);
      pushLine(buf, padReceiptLine(` ${qtyPart}`, amtPart, LINE_WIDTH));
    }
  }

  pushLine(buf, dash);
  pushLine(buf, padReceiptLine('Subtotal:', `Rs.${formatInrNumber(inv.subtotal)}`, LINE_WIDTH));
  if (Number(inv.discount) > 0) {
    pushLine(buf, padReceiptLine('Discount:', `-Rs.${formatInrNumber(inv.discount)}`, LINE_WIDTH));
  }
  pushLine(buf, '='.repeat(LINE_WIDTH));

  buf.push(0x1b, 0x45, 0x01); // bold
  buf.push(0x1d, 0x21, 0x01); // double height
  pushLine(buf, padReceiptLine('TOTAL:', `Rs.${formatInrNumber(inv.total)}`, LINE_WIDTH));
  buf.push(0x1d, 0x21, 0x00);
  buf.push(0x1b, 0x45, 0x00);

  pushLine(buf, padReceiptLine('Paid:', `Rs.${formatInrNumber(inv.paid)}`, LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, padReceiptLine('Balance Due:', `Rs.${formatInrNumber(inv.due)}`, LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x00);

  if (inv.notes) {
    pushLine(buf, dash);
    for (const ln of wrapLine(`Note: ${inv.notes}`)) pushLine(buf, ln);
  }

  // UPI QR Code bitmap when balance is due
  if (qrDataUrl && Number(inv.due) > 0) {
    const qrRaster = await imageToEscPosRaster(qrDataUrl, 208, 208, 128, false);
    if (qrRaster) {
      pushLine(buf, dash);
      buf.push(0x1b, 0x61, 0x01);
      buf.push(0x1b, 0x45, 0x01);
      pushLine(buf, 'Scan to Pay via UPI');
      buf.push(0x1b, 0x45, 0x00);
      buf.push(...qrRaster);
      if (settings.upi) pushLine(buf, settings.upi);
      buf.push(0x1b, 0x45, 0x01);
      pushLine(buf, `Due: Rs.${formatInrNumber(inv.due)}`);
      buf.push(0x1b, 0x45, 0x00);
      buf.push(0x1b, 0x61, 0x00);
    }
  }

  if (Number(inv.due) <= 0 && Number(inv.total) > 0) {
    pushLine(buf, dash);
    buf.push(0x1b, 0x61, 0x01);
    buf.push(0x1b, 0x45, 0x01);
    pushLine(buf, '+------------------+');
    pushLine(buf, '|    FULL PAID     |');
    pushLine(buf, '+------------------+');
    buf.push(0x1b, 0x45, 0x00);
    buf.push(0x1b, 0x61, 0x00);
  }

  pushLine(buf, dash);
  buf.push(0x1b, 0x61, 0x01);
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, 'Thank you! Visit again.');
  buf.push(0x1b, 0x45, 0x00);
  buf.push(0x1b, 0x61, 0x00);

  // Feed paper past tear bar + partial cut (safely ignored on non-cutter printers)
  buf.push(0x0a, 0x0a, 0x0a, 0x0a);
  buf.push(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(buf);
}

/**
 * Encodes a complete 58mm ESC/POS customer statement (shop header, farmer profile totals,
 * all invoices, all payments, running balance, and optional UPI QR for Overall Due).
 */
export async function buildEscPosStatementBytes(
  settings: ShopSettings,
  cust: Customer,
  invoices: Invoice[],
  payments: Payment[],
  statement: StatementEntry[],
  qrDataUrl?: string
): Promise<Uint8Array> {
  const buf: number[] = [];
  const dash = '-'.repeat(LINE_WIDTH);

  buf.push(0x1b, 0x40); // ESC @ Initialize
  buf.push(0x1b, 0x74, 0x00); // PC437

  buf.push(0x1b, 0x61, 0x01); // Center
  buf.push(0x1b, 0x45, 0x01);
  buf.push(0x1d, 0x21, 0x01);
  pushLine(buf, settings.shop_name);
  buf.push(0x1d, 0x21, 0x00);
  buf.push(0x1b, 0x45, 0x00);
  if (settings.owner_name) pushLine(buf, settings.owner_name);
  if (settings.address) for (const ln of wrapLine(settings.address)) pushLine(buf, ln);
  if (settings.phone) pushLine(buf, `Ph: ${settings.phone}`);
  pushLine(buf, dash);
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, 'CUSTOMER STATEMENT');
  buf.push(0x1b, 0x45, 0x00);
  buf.push(0x1b, 0x61, 0x00);

  pushLine(buf, dash);
  for (const ln of wrapLine(`Farmer: ${cust.name}`)) pushLine(buf, ln);
  if (cust.phone) pushLine(buf, `Phone: ${cust.phone}`);
  if (cust.farmer_id) pushLine(buf, `Farmer ID: ${cust.farmer_id}`);
  if (cust.address) for (const ln of wrapLine(`Addr: ${cust.address}`)) pushLine(buf, ln);

  pushLine(buf, dash);
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, 'PROFILE SUMMARY');
  buf.push(0x1b, 0x45, 0x00);
  pushLine(buf, padReceiptLine('Total Bought:', `Rs.${formatInrNumber(cust.total_bought)}`, LINE_WIDTH));
  pushLine(buf, padReceiptLine('Total Paid:', `Rs.${formatInrNumber(cust.total_paid)}`, LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, padReceiptLine('Overall Due:', `Rs.${formatInrNumber(cust.due)}`, LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x00);

  // All Invoices
  pushLine(buf, dash);
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, padReceiptLine(`INVOICES (${invoices.length})`, 'Total / Due', LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x00);
  if (invoices.length === 0) {
    pushLine(buf, 'No invoices');
  } else {
    for (const inv of invoices) {
      pushLine(buf, padReceiptLine(`${inv.invoice_no}`, `Rs.${formatInrNumber(inv.total)}`, LINE_WIDTH));
      const dLabel = fmtDate(inv.invoice_date);
      const status = Number(inv.due) <= 0 ? 'PAID' : `Due Rs.${formatInrNumber(inv.due)}`;
      pushLine(buf, padReceiptLine(` ${dLabel}`, status, LINE_WIDTH));
    }
  }

  // All Payments
  pushLine(buf, dash);
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, padReceiptLine(`PAYMENTS (${payments.length})`, 'Amount', LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x00);
  if (payments.length === 0) {
    pushLine(buf, 'No payments');
  } else {
    for (const p of payments) {
      pushLine(
        buf,
        padReceiptLine(
          `${fmtDate(p.payment_date)} ${String(p.mode || '').toUpperCase()}`,
          `Rs.${formatInrNumber(p.amount)}`,
          LINE_WIDTH
        )
      );
    }
  }

  // Running balance snapshot
  if (statement.length > 0) {
    pushLine(buf, dash);
    buf.push(0x1b, 0x45, 0x01);
    pushLine(buf, padReceiptLine('LEDGER', 'Bal', LINE_WIDTH));
    buf.push(0x1b, 0x45, 0x00);
    for (const row of statement) {
      const left = `${row.date.slice(5)} ${row.ref}`.slice(0, 19);
      const delta = row.debit ? `+${row.debit.toFixed(0)}` : `-${row.credit.toFixed(0)}`;
      pushLine(buf, padReceiptLine(`${left}`, `${delta} | ${row.balance.toFixed(0)}`, LINE_WIDTH));
    }
  }

  pushLine(buf, '='.repeat(LINE_WIDTH));
  buf.push(0x1b, 0x45, 0x01);
  buf.push(0x1d, 0x21, 0x01);
  pushLine(buf, padReceiptLine('DUE:', `Rs.${formatInrNumber(cust.due)}`, LINE_WIDTH));
  buf.push(0x1d, 0x21, 0x00);
  buf.push(0x1b, 0x45, 0x00);

  if (qrDataUrl && Number(cust.due) > 0) {
    const qrRaster = await imageToEscPosRaster(qrDataUrl, 208, 208, 128, false);
    if (qrRaster) {
      pushLine(buf, dash);
      buf.push(0x1b, 0x61, 0x01);
      buf.push(0x1b, 0x45, 0x01);
      pushLine(buf, 'Scan to Pay via UPI');
      buf.push(0x1b, 0x45, 0x00);
      buf.push(...qrRaster);
      if (settings.upi) pushLine(buf, settings.upi);
      pushLine(buf, `Due: Rs.${formatInrNumber(cust.due)}`);
      buf.push(0x1b, 0x61, 0x00);
    }
  } else if (Number(cust.due) <= 0 && Number(cust.total_bought) > 0) {
    pushLine(buf, dash);
    buf.push(0x1b, 0x61, 0x01);
    buf.push(0x1b, 0x45, 0x01);
    pushLine(buf, '+------------------+');
    pushLine(buf, '|    FULL PAID     |');
    pushLine(buf, '+------------------+');
    buf.push(0x1b, 0x45, 0x00);
    buf.push(0x1b, 0x61, 0x00);
  }

  pushLine(buf, dash);
  buf.push(0x1b, 0x61, 0x01);
  buf.push(0x1b, 0x45, 0x01);
  pushLine(buf, 'Thank you! Visit again.');
  buf.push(0x1b, 0x45, 0x00);
  buf.push(0x1b, 0x61, 0x00);

  buf.push(0x0a, 0x0a, 0x0a, 0x0a);
  buf.push(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(buf);
}

async function findWritableCharacteristic(server: BleGattServer): Promise<BleCharacteristic> {
  // Prefer known thermal printer service UUIDs first.
  for (const uuid of THERMAL_SERVICE_UUIDS) {
    try {
      const svc = await server.getPrimaryService(uuid);
      const chars = await svc.getCharacteristics();
      const found = chars.find(
        (c) => Boolean(c.properties.writeWithoutResponse || c.properties.write)
      );
      if (found) return found;
    } catch {
      // Service not present on this device; try next.
    }
  }

  // Fallback: inspect all available primary services.
  const allServices = await server.getPrimaryServices();
  for (const svc of allServices) {
    try {
      const chars = await svc.getCharacteristics();
      const found = chars.find(
        (c) => Boolean(c.properties.writeWithoutResponse || c.properties.write)
      );
      if (found) return found;
    } catch {
      // ignore unreadable services
    }
  }

  throw new Error('Could not find a printable Bluetooth channel on this device.');
}

async function writeChunkedBle(char: BleCharacteristic, bytes: Uint8Array): Promise<void> {
  const chunkSize = 100;
  const canWithoutResp =
    Boolean(char.properties.writeWithoutResponse) &&
    typeof char.writeValueWithoutResponse === 'function';

  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.slice(i, i + chunkSize);
    if (canWithoutResp && char.writeValueWithoutResponse) {
      await char.writeValueWithoutResponse(chunk);
    } else if (char.writeValue) {
      await char.writeValue(chunk);
    } else {
      throw new Error('Bluetooth printer characteristic is not writable.');
    }
    await new Promise((r) => window.setTimeout(r, 18));
  }
}

/** Sends raw ESC/POS bytes directly to a 58mm BLE thermal printer (caches device for 1-click reprints). */
export async function printViaBluetooth(bytes: Uint8Array): Promise<string> {
  const nav = getPrinterApis();
  if (!nav.bluetooth) {
    throw new Error(
      'Web Bluetooth is not enabled in this browser. Open in Chrome/Edge, or use Classic BT / COM Port.'
    );
  }

  if (!cachedBleDevice || !cachedBleChar || !cachedBleDevice.gatt?.connected) {
    const device = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: THERMAL_SERVICE_UUIDS,
    });
    if (!device.gatt) {
      throw new Error('Selected device does not support Bluetooth printing.');
    }
    device.addEventListener('gattserverdisconnected', () => {
      cachedBleChar = null;
    });
    const server = await device.gatt.connect();
    const char = await findWritableCharacteristic(server);
    cachedBleDevice = device;
    cachedBleChar = char;
  }

  try {
    await writeChunkedBle(cachedBleChar, bytes);
  } catch (err) {
    // Reconnect once if a stale link dropped between prints.
    if (cachedBleDevice?.gatt) {
      const server = await cachedBleDevice.gatt.connect();
      const char = await findWritableCharacteristic(server);
      cachedBleChar = char;
      await writeChunkedBle(char, bytes);
    } else {
      throw err;
    }
  }

  return cachedBleDevice?.name || 'Bluetooth Printer';
}

/** Sends raw ESC/POS bytes via a Classic Bluetooth virtual COM port or USB Serial thermal printer. */
export async function printViaSerial(bytes: Uint8Array, baudRate = 9600): Promise<void> {
  const nav = getPrinterApis();
  if (!nav.serial) {
    throw new Error(
      'COM / USB Serial printing requires Chrome or Edge on desktop.'
    );
  }

  if (!cachedSerialPort || !cachedSerialPort.writable) {
    const port = await nav.serial.requestPort();
    try {
      await port.open({ baudRate });
    } catch {
      // Port may already be open from an earlier session.
    }
    cachedSerialPort = port;
  }

  const writable = cachedSerialPort.writable;
  if (!writable) throw new Error('Selected COM port is not writable.');

  const writer = writable.getWriter();
  try {
    const chunkSize = 256;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      await writer.write(bytes.slice(i, i + chunkSize));
      await new Promise((r) => window.setTimeout(r, 12));
    }
  } finally {
    writer.releaseLock();
  }
}
