import type {
  Condition,
  Defect,
  Device,
  Included,
  Repaired,
  Seller,
  Status,
  WaterDamage,
} from './fields';

export type SecondHandDevice = Device;
export type SecondHandCondition = Condition;
export type SecondHandSeller = Seller;
export type SecondHandStatus = Status;
export type SecondHandRepaired = Repaired;
export type SecondHandWaterDamage = WaterDamage;
export type SecondHandDefect = Defect;
export type SecondHandIncluded = Included;

export type SecondHandDetails = Record<string, string | number | boolean>;

export type SecondHandSort = 'newest' | 'cheap' | 'expensive';

export type SecondHandCard = {
  slug: string;
  device: SecondHandDevice;
  brandName: string | null;
  model: string;
  color: string | null;
  priceTmt: number;
  imgUrl: string | null;
  condition: SecondHandCondition;
  seller: SecondHandSeller;
  sellerCity: string | null;
  storageGb: number | null;
  batteryHealth: number | null;
};

export type SecondHandItem = SecondHandCard & {
  imgUrls: string[];
  repaired: string;
  waterDamage: string;
  defects: string[];
  included: string[];
  note: string | null;
  details: SecondHandDetails;
  warrantyDays: number | null;
  sellerName: string | null;
  sellerPhone: string | null;
  createdAt: string;
  isSold: boolean;
};

export type SecondHandAdminItem = SecondHandItem & {
  id: string;
  brandId: string | null;
  imei: string | null;
  sellerAgreed: boolean;
  accountRemoved: boolean;
  ownerName: string | null;
  status: SecondHandStatus;
  expiresAt: string | null;
  isExpired: boolean;
};

export type SecondHandFilters = {
  device?: SecondHandDevice;
  brandId?: string;
  condition?: SecondHandCondition;
  seller?: SecondHandSeller;
  minPrice?: number;
  maxPrice?: number;
  sort: SecondHandSort;
  page: number;
};

export type SecondHandInput = {
  device: SecondHandDevice;
  brandId: string | null;
  model: string;
  color: string | null;
  priceTmt: number;
  condition: SecondHandCondition;
  repaired: SecondHandRepaired;
  waterDamage: SecondHandWaterDamage;
  defects: SecondHandDefect[];
  included: SecondHandIncluded[];
  note: string | null;
  details: SecondHandDetails;
  warrantyDays: number | null;
  accountRemoved: boolean;
  imei: string | null;
  seller: SecondHandSeller;
  sellerName: string | null;
  sellerPhone: string | null;
  sellerCity: string | null;
  sellerAgreed: boolean;
};
