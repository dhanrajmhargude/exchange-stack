import type {
  Depth,
  Fill,
} from "../types/common-types";

import type { PerpsOrder, PerpsOrderBook } from "../types/perps-exchange-store-types";

import { BalanceStore, balanceStore } from "./balance-store";
import { randomUUID } from "crypto";

class PerpsExchangeStore {

    private static readonly PERPS_MARKETS = [
        "BTC_USD",
        "ETH_USD",
        "ETH_BTC",
        "BTC_SOL",
    ];
    
    private static readonly Perp_Assest = new Set<string>(
        this.PERPS_MARKETS.flatMap((m) => m.split("_"))
    )
    
    private perpsOrderBooks = new Map <string , PerpsOrderBook>();
    private perpsorders = new Map<string, PerpsOrder>();

    constructor(private balanceStore : BalanceStore){
        this.initialSpotOrderBook();
    }

    private initialSpotOrderBook():void{
        
        for (const market of PerpsExchangeStore.PERPS_MARKETS) {
            this.perpsOrderBooks.set(market, { bids: [], asks: [] });
        }
    }
    createPerpsOrder(
    input: Omit<
      PerpsOrder,
      | "orderId"
      | "filledQuantity"
      | "fills"
      | "status"
      | "timestamp"
      | "avgPrice"
    >,
    ): unknown {
        throw new Error("not implmented createOrder");
    }

    cancelPerpsOrder(_market: string, orderId: string): PerpsOrder {
        throw new Error("not implmented cancelOrder");
    } 

    getPerpsOrder(orderId: string  , userId: string) : unknown {
        throw new Error("not implmented cancelOrder");
    }

    getDepth(market: string): Depth {
        throw new Error("not implmented getDepth");
    }
    //getPosition(userId, market) — a user's open position in a specific market

    getPosition(userId: string, market: string) {
        throw new Error("not implmented getPositions");
    }
    // getUserPositions(userId) — all positions across all perps markets for a user

    getUserBalance(userId : string ){
        throw new Error("user balance not found")
    }
    getUserPosition(userId: string) {
        throw new Error("not implmented getPositions");
    }

}
export const perpsExchangeStore = new PerpsExchangeStore(balanceStore);