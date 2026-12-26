import type { LangCode, ShopSettings } from './types.ts';

export const SESSION_MAX_AGE_HOURS = 72;
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_HOURS * 60 * 60 * 1000;
export const SESSION_LOGIN_AT_KEY = 'kb_last_login_at';

export const BASE_UNITS = ['kg', 'gram', 'ton', 'quintal', 'ml', 'lit', 'piece'] as const;

export const PACK_UNITS = [
  'bottle',
  'bag',
  'pack',
  'box',
  'sack',
  'pouch',
  'sachet',
  'tin',
  'tube',
  'can',
  'jar',
  'dozen',
  'piece',
] as const;

export const PRODUCT_CATEGORIES = [
  'Insecticide',
  'Fungicide',
  'Herbicide',
  'Spreader',
  'PGR',
  'Bio stimulant',
  'Fertilizer',
  'Micro Nutrient',
  'Seed',
] as const;

export const SUPPLIER_CATEGORIES = [
  'Fertilizer',
  'Pesticide',
  'Seed',
  'Equipment',
  'Other',
] as const;

export const DEFAULT_SETTINGS: ShopSettings = {
  id: 1,
  shop_name: 'Krishi Bandhu',
  owner_name: 'Gourgopal Das',
  address: 'Kutki, Belda, West Medinipur, 721451',
  license: 'P04583',
  upi: '8158015368@ptyes',
  phone: '',
  email: '',
  logo: '',
};

export const CATEGORY_COLORS: Record<string, string> = {
  Fertilizer: 'text-emerald-700 dark:text-emerald-400',
  Pesticide: 'text-red-700 dark:text-red-400',
  Insecticide: 'text-red-700 dark:text-red-400',
  Fungicide: 'text-violet-700 dark:text-violet-400',
  Herbicide: 'text-orange-700 dark:text-orange-400',
  Seed: 'text-amber-700 dark:text-amber-400',
  Equipment: 'text-blue-700 dark:text-blue-400',
  Spreader: 'text-cyan-700 dark:text-cyan-400',
  PGR: 'text-pink-700 dark:text-pink-400',
  'Bio stimulant': 'text-lime-700 dark:text-lime-400',
  'Micro Nutrient': 'text-purple-700 dark:text-purple-400',
  Other: 'text-slate-600 dark:text-slate-400',
};

export const TRANSLATIONS: Record<LangCode, Record<string, string>> = {
  en: {
    dashboard: 'Dashboard',
    customers: 'Customers',
    products: 'Products',
    seeds: 'Seeds',
    invoices: 'Invoices',
    suppliers: 'Suppliers',
    purchases: 'Purchases',
    returns: 'Returns',
    expenses: 'Expenses',
    analytics: 'Analytics',
    profit: 'Profit & Loss',
    margin: 'Margin',
    health: 'Shop Health',
    reports: 'Reports',
    import: 'Import',
    myshop: 'My Shop',
    logout: 'Sign out',
    calculator: 'Calculator',
  },
  bn: {
    dashboard: 'ড্যাশবোর্ড',
    customers: 'গ্রাহক',
    products: 'পণ্য',
    seeds: 'বীজ',
    invoices: 'বিল',
    suppliers: 'সরবরাহকারী',
    purchases: 'ক্রয়',
    returns: 'ফেরত',
    expenses: 'খরচ',
    analytics: 'বিশ্লেষণ',
    profit: 'লাভ-ক্ষতি',
    margin: 'মার্জিন',
    health: 'দোকানের অবস্থা',
    reports: 'রিপোর্ট',
    import: 'ইমপোর্ট',
    myshop: 'আমার দোকান',
    logout: 'লগ আউট',
    calculator: 'ক্যালকুলেটর',
  },
};

export function translate(lang: LangCode, key: string): string {
  return TRANSLATIONS[lang]?.[key] || TRANSLATIONS.en[key] || key;
}
