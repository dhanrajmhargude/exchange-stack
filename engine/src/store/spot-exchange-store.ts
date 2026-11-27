import type {
  Depth,
  Order,
  OrderBook,
  Fill,
} from "../types/exchange-store-types";

import { randomUUID } from "crypto";

class SpotExchangeStore {
  
  private static readonly SPOT_MARKET = [
    "BTC_USD",
    "ETH_USD",
  ]
  
  private static readonly SPOT_ASSET = new Set<string>(
    this.SPOT_MARKET.flatMap((m)=> m.split("_"))
  )

  private balance = new Map<string, Map<string, number>>();
  private locked = new Map<string, Map<string, number>>();
  private orderBooks = new Map<string, OrderBook>();

  constructor() {
    this.initialOrderBook();
  }

  private initialOrderBook():void{
    for(const market of SpotExchangeStore.SPOT_MARKET){
      this.orderBooks.set(market , {
        bids: [],
        asks:[],
      });
    }
  }

  private initializeBalance(): void {
    console.log("initializeBalance called");
  }
  private initializeLocked(): void {
    console.log("initializeLocked called");
  }
  
  private lock ( userId : string, assets : string, amount : number): void{
    const currentBalance = this.balance.get(userId);

    if (!currentBalance) {
      throw new Error("user balance not found");
    }
    const currentBalanceAmount = currentBalance.get(assets) || 0 ;

    if ( currentBalanceAmount < amount ){
      throw new Error("balance is less than amount to lock");
    }

    let currentLocked = this.locked.get(userId);

    if(!currentLocked){
      currentLocked = new Map<string, number>();
      this.locked.set(userId, currentLocked);
    }

    currentLocked.set(
      assets,
      (currentLocked.get(assets) || 0 ) + amount,
    )

    currentBalance.set(
      assets ,
      currentBalanceAmount - amount 
    )
  }

  private unlock(userId: string, asset: string, amount: number): void {
    const currentBalance = this.balance.get(userId);

    if (!currentBalance) {
      throw new Error("user balance not found");
    }

    const currentBalanceAmount = currentBalance.get(asset) || 0;

    const currentLocked = this.locked.get(userId);

    if (!currentLocked) {
      throw new Error("locked balance not found");
    }

    const currentLockedAmount = currentLocked.get(asset) || 0;

    if (currentLockedAmount < amount) {
      throw new Error("not enough locked balance");
    }

    currentLocked.set(
      asset,
      currentLockedAmount - amount
    );

    currentBalance.set(
      asset,
      currentBalanceAmount + amount
    );
  }

  private deductedlock(userId: string, asset: string, amount: number): void {
    const currentLocked  = this.locked.get(userId);

    if (!currentLocked) {
      throw new Error("locked balance not found");
    }

    const currentLockedAmount = currentLocked.get(asset) || 0 ;
    
    if( currentLockedAmount < amount){
      throw new Error("not enough to deduct")
    }

    currentLocked.set(
      asset,
      currentLockedAmount - amount
    );

  }

  private credit(userId: string, asset: string, amount: number): void {
    const currentBalance  = this.balance.get(userId);
    
    if (!currentBalance) {
      throw new Error("user balance not found");
    }

    const currentBalanceAmount = currentBalance.get(asset) || 0;

    currentBalance.set(
      asset,
      currentBalanceAmount + amount
    );
  }

  private checksForCreateOrder(
    input: Omit<
      Order,
      | "orderId"
      | "filledQuantity"
      | "fills"
      | "status"
      | "timestamp"
      | "avgPrice"
    >,
  ): void {
    if (!SpotExchangeStore.SPOT_MARKET.includes(input.market)) {
      throw new Error("invalid market");
    }

    if (input.side !== "buy" && input.side !== "sell") {
      throw new Error("invalid side");
    }

    if (
      input.orderType !== "limit" &&
      input.orderType !== "market"
    ) {
      throw new Error("invalid order type");
    }

    if (
      !Number.isFinite(input.quantity) ||
      input.quantity <= 0
    ) {
      throw new Error("quantity must be positive");
    }

    if (
      input.orderType === "limit" &&
      (!Number.isFinite(input.price) || input.price <= 0)
    ) {
      throw new Error("price must be positive for limit order");
    }
  }
}