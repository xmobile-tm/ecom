import type { AdminOverview } from '@/lib/adminOverviewTypes';
import { ResponseApi } from '@/pages/lib/types';
import {
  getChatsNeedingAttention,
  getHiddenProducts,
  getOrdersOverview,
  getPricesOverview,
} from '../services/overviewService';
import type { OverviewQuery } from '../validators/overviewValidators';

export async function getOverviewController({
  limit,
  hiddenLimit,
}: OverviewQuery): Promise<{
  resp: ResponseApi<AdminOverview>;
  status: number;
}> {
  try {
    const [chats, orders, prices, hiddenProducts] = await Promise.all([
      getChatsNeedingAttention(limit),
      getOrdersOverview(limit),
      getPricesOverview(),
      getHiddenProducts(hiddenLimit),
    ]);
    return {
      resp: { success: true, data: { chats, orders, prices, hiddenProducts } },
      status: 200,
    };
  } catch (error: any) {
    return {
      resp: {
        success: false,
        message: error.message || 'Failed to load overview',
      },
      status: 500,
    };
  }
}
