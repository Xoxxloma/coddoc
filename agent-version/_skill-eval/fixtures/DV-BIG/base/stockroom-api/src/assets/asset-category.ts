/** Категории оборудования; справочник фронта держит те же значения. */
export const ASSET_CATEGORIES = ['LAPTOP', 'MONITOR', 'PHONE', 'PRINTER', 'NETWORK', 'FURNITURE', 'OTHER'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export const CATEGORY_TITLES: Record<AssetCategory, string> = {
  LAPTOP: 'Ноутбук',
  MONITOR: 'Монитор',
  PHONE: 'Телефон',
  PRINTER: 'Принтер',
  NETWORK: 'Сетевое оборудование',
  FURNITURE: 'Мебель',
  OTHER: 'Прочее',
};
