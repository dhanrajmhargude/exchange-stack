import type {
  Depth,
  SpotOrder,
  SpotOrderBook,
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
  private spotOrderBook = new Map<string, SpotOrderBook>();
  private orders = new Map<string, SpotOrder>();
  
  constructor() {
    this.initialOrderBook();
  }

  private initialOrderBook():void{
    for(const market of SpotExchangeStore.SPOT_MARKET){
      this.spotOrderBook.set(market , {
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
  
  private lock ( userId : string, assets : string, amount : number): void{ //lock the amount for the trade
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
      currentLocked = new Map<string, number>();  // if lock map crearted for first time trade execution 
      this.locked.set(userId, currentLocked);
    }

    currentLocked.set(
      assets,
      (currentLocked.get(assets) || 0 ) + amount,   //lock kar dena function 
    )

    currentBalance.set(
      assets ,
      currentBalanceAmount - amount  //wallet se amount ghata dena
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
      currentLockedAmount - amount      //remove the amount from the lock 
    );

    currentBalance.set(
      asset,
      currentBalanceAmount + amount    // so now this userid se lock amount ghata diya and set thr balance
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
      currentLockedAmount - amount  //deduct amount from the lock for the transfer 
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
      currentBalanceAmount + amount      //credit the amount the f
    );
  }

  private checksForCreateOrder(
    input: Omit<   // omit <spotOrder | "orderId"> matlab yeh sub hata do 
      SpotOrder,
      | "orderId"
      | "filledQuantity"
      | "fills"
      | "status"
      | "timestamp"
      | "avgPrice"
    >,
  ): void {
    if (!SpotExchangeStore.SPOT_MARKET.includes(input.market)) {          //checking market is valid 
      throw new Error("invalid market");
    }

    if (input.side !== "buy" && input.side !== "sell") {    // either buy or sell no between that
      throw new Error("invalid side");
    }

    if (
      input.orderType !== "limit" &&          //either type should be there 
      input.orderType !== "market"
    ) {
      throw new Error("invalid order type");
    }

    if (
      !Number.isFinite(input.quantity) ||   //quantity must be positive 
      input.quantity <= 0
    ) {
      throw new Error("quantity must be positive");
    }

    if (
      input.orderType === "limit" &&
      (!Number.isFinite(input.price) || input.price <= 0) // dp limit order is positive and all 
    ) {
      throw new Error("price must be positive for limit order");
    }
  }

  createOrder(
    input : Omit<
    SpotOrder,
      | "orderId"
      | "filledQuantity"
      | "fills"
      | "status"
      | "timestamp"
      | "avgPrice"
    >,
  ): SpotOrder {
    this.checksForCreateOrder(input);       //checking ki does it validate all are req input 

    const [base, quote] = input.market.split("_");  //base yanni the thing which we have and quote againt which we get it 

    if (!base || !quote) {
      throw new Error("invalid market format");
    }

    const asset = input.side === "buy" ? quote : base  // if buy hai toh againt quote hi buy hoga 

    let amountToLock : number ;

    if(input.side === "buy"){

      if(input.orderType === "limit"){
        const cost = input.price * input.quantity; // price joh lock karni hai against the quantity in limit order  
        amountToLock = cost ;
      }else{
        const currentBalance = this.balance.get(input.userId)?.get(quote) || 0 ;
        amountToLock = currentBalance;          // price direct lock form the actual market order price 
        if (amountToLock <= 0) {
          throw new Error("insufficient quote balance for market buy");
        }
      }
    }else{
      const currentBalance =
      this.balance.get(input.userId)?.get(base) || 0;    

      amountToLock = input.quantity; // input.quanitity joh available hai wahi sell karna ha 

      if (currentBalance < amountToLock) {
        throw new Error("insufficient base balance for market sell");
      }
    }

    let orderId = randomUUID(); // each order assign new id 
    while (this.orders.has(orderId)) { 
      orderId = randomUUID();
    }

    const order: SpotOrder = {  //order object 
      ...input,
      orderId,
      filledQuantity: 0,
      status: "OPEN",
      fills: [],
      timestamp: Date.now(),
      avgPrice: 0,  
    };
    
    this.lock(input.userId, asset, amountToLock); // lock the amount 
    this.orders.set(orderId, order);
    
    const oppositeSide = input.side === "buy" ? "asks" : "bids" // oppposit side of the trade hai : Ask  = sell : Bids = buy 

    const ob = this.spotOrderBook.get(input.market) || { bids: [], asks: [] }; // it tell order book hai toh retirive it if not create the empty one  
    if (!ob) {
      throw new Error("order book not found");
    }
    const toIterate = ob[oppositeSide]; //yeh opposite of engine laatha hai

    while(order.filledQuantity < order.quantity && toIterate.length > 0){
      const bestOrder = toIterate[0]!; // take the 0 index bestorder 
      
      if(input.orderType === "limit"){
        if(input.side === "buy" && bestOrder!.price > input!.price){    //price greater hai then what break 
          break;
        }
      } else{
        if(input.side === "sell" && bestOrder!.price < input!.price){  //break if the input price jyadda for sell asking 
          break;
        }
      }

      const remainingMakerQuantity = bestOrder.quantity - bestOrder.filledQuantity; // remaining quantity joh maker has 
      const remainingTakerQuantity = order.quantity - order.filledQuantity; // remaining quantity joh taker has 
      const qtyToFill = Math.min(remainingMakerQuantity , remainingTakerQuantity); // taking min so we can understand what is the min need joh hai woh lelnge so trade can be executed 

      const fillPrice = bestOrder.price; // this would be on the maker side the maker because the taker can offer lot but it wont be as this is best price the maker has to offer 
      
      const fill: Fill = {
        price: fillPrice,
        quantity: qtyToFill,
        timestamp: Date.now(),
        makerOrderId: bestOrder.orderId,
        takerOrderId: order.orderId,
      };
    
      order.fills.push(fill);
      order.filledQuantity += qtyToFill;
      bestOrder.fills.push(fill);
      bestOrder.filledQuantity += qtyToFill;
      
      //avg price of this whole purchase 
      order.avgPrice = (order.avgPrice * (order.filledQuantity - fill.quantity) + fillPrice * fill.quantity) / order.filledQuantity;
      bestOrder.avgPrice = (bestOrder.avgPrice * (bestOrder.filledQuantity - fill.quantity) + fillPrice * fill.quantity ) / bestOrder.filledQuantity;
      
      //both the price are locked for both and update 
      const makerUserId = bestOrder.userId;
      const takerUserId = order.userId;

      if(input.side === "buy"){
        this.deductedlock(
          takerUserId,
          quote,
          fillPrice * fill.quantity,
        );
        this.credit(
          makerUserId,
          base,
          fill.quantity
        );
        this.deductedlock(
          makerUserId ,
          base,
          fill.quantity
        );
        this.credit(
          takerUserId,
          quote,
          fillPrice * fill.quantity
        );
      }else{
        this.deductedlock(
          takerUserId,
          base,
          fill.quantity,
        );
        this.credit(
          makerUserId,
          quote,
          fillPrice * fill.quantity
        );
        this.deductedlock(
          makerUserId ,
          quote,
          fillPrice * fill.quantity
        );
        this.credit(
          takerUserId,
          quote,
          fill.quantity
        );
      }
      //refunding the price difference || unlock the funds remaininng 
      if(input.orderType === "limit" && input.side === "buy"){
        const deltaToUnlock = (input.price - fillPrice) * fill.quantity;
        if( deltaToUnlock > 0){
          this.unlock( takerUserId , quote , deltaToUnlock)
        }
      }

      //updating the maker order status 
      if(bestOrder.filledQuantity >= bestOrder.quantity){
        bestOrder.status = "FILLED";
        toIterate.shift();//shift because what we want is filled and shift 
      }else{
        bestOrder.status = "PARTIALLY_FILLED"
      }

      // updating the taker order status
      if(order.filledQuantity >= order.quantity){
        order.status = "FILLED"
      }else if(order.filledQuantity > 0 ){
        order.status = "PARTIALLY_FILLED"
      }
    }

    if(order.orderType === "market" && order.side === "buy"){
      const amountToUnlock = //jab liquidity kam ho or market order na filll then unloack the fund tarnsfer it back 
      amountToLock - 
      order.fills.reduce(
        ( acc , fill ) => acc + fill.price * fill.quantity, 
        0
      )
      if(amountToUnlock > 0 ){
        this.unlock(order.userId , quote , amountToUnlock)
      }
    }

    if(order.filledQuantity < order.quantity){
      //aseller side whether the filled what we want 
      if(order.orderType === "market"){
        order.status = "PARTIALLY_CANCELLED"; 

        if(order.filledQuantity === 0 ){
          order.status = "CANCELLED";
        }

        if(order.side === "sell"){
          this.unlock(
            order.userId , 
            base,
            order.quantity - order.filledQuantity
          )
        }
        return order;
      }

      //type lmit hoga
      const sameSide: "bids" | "asks" = input.side === "buy" ? "bids" : "asks";
      ob[sameSide].push(order);

      ob[sameSide].sort((a, b) => {
    // price time priority maintain krne k liye sort krna pdega
    // TODO: replace push+sort (O(n log n)) with an O(n) insertion walk to the correct price-time position
        if (a.price === b.price) {
          return a.timestamp - b.timestamp;
        }

        return input.side === "buy"
          ? b.price - a.price
          : a.price - b.price;
      });
    }
    return order;
  }

  cancelOrder(_market :string , orderId : string): SpotOrder {
    const order = this.orders.get(orderId)
    if(!order){
      throw new Error("order now found")
    }

    if (
      order.status === "FILLED" ||
      order.status === "CANCELLED" ||
      order.status === "PARTIALLY_CANCELLED"
    ) {
     throw new Error(`order cannot be cancelled (status: ${order.status})`);
    }
    
    const side = order.side;
    const isOrderSide = side === "buy" ? "bids" : "asks"
    const ob  = this.spotOrderBook.get(order.market)
    if(!ob){
      throw new Error("market not found");
    }

    const orders = ob[isOrderSide]
     
    const index = orders.findIndex(
      (o) => o.orderId === orderId
    )

    if(index === -1){
      throw new Error("order not found in order book");
    }

    orders.splice(index, 1);

    if (order.filledQuantity === 0) {
      order.status = "CANCELLED";
    } else {
      order.status = "PARTIALLY_CANCELLED";
    }

    // DO: refund locked balance.
    if(side === "buy"){
      const quote = order.market.split("_")[1]!
      const amountToUnlock = (order.quantity - order.filledQuantity) * order.price
      this.unlock(order.userId ,quote , amountToUnlock)
    }else{
      // for sell order we have unlocked the asset which we need to refund
      const base = order.market.split("_")[0]!
      const amountToUnlock = order.quantity - order.filledQuantity
      this.unlock(order.userId , base , amountToUnlock)
    }
    return order ; 
  }
  getOrder(orderId : string) : unknown{
    const getTheOrder = this.orders.get(orderId)

    if(!getTheOrder){
      throw new Error ("order not found")
    }

    return getTheOrder; 
  }

  getUserBalance(userId: string): Record<string, number> {
    const getTheBalance = this.balance.get(userId);

    if (!getTheBalance) {
      return {};
    }
    
    // return m;  as map is not serializable(bcoz => ) we need to convert it to object
    return Object.fromEntries(getTheBalance);
  }
  
  deposit(userId:string , asset : string , amount : number): Record<string, number> {
    if(!SpotExchangeStore.SPOT_ASSET.has(asset)){
      throw new Error (" invalid asset ");    
    }
    const currentBalance = this.balance.get(userId)  || new Map<string , number>();
    currentBalance.set(asset , (currentBalance.get(asset) || 0 ) + amount)
    this.balance.set(userId , currentBalance)
    
    return this.getUserBalance(userId);
  }

  getDepth(market:string) : Depth{
    // ISME AGGREGATE KR RHE H AND THIS WILL BE accessed very more number of times compared to createOrder and cancelOrder(which will affect this)
    // so this can be optimized by storing aggregated order book and updating it on every createOrder and cancelOrder
 
    if(!SpotExchangeStore.SPOT_MARKET.includes(market)){
      throw new Error ("invalid markett")
    }

    const n = this.spotOrderBook.get(market)
    
    if(!n){
      throw new Error("market not found")
    }

    // bids are sorted based on price-time priority,
    // in bids we store order so we have in bids multipple same prices (sorted)
    // we needd to return price,count_remaining for each price level, so we need to convert order to price level

    const bidLevels = new Map < number , number>();

    for(const order of n.bids){
      const remainingQty = order.quantity - order.filledQuantity;

      bidLevels.set(
        order.price , 
        (bidLevels.get(order.price)|| 0) + remainingQty
      )
    }
    const askLevels = new Map < number , number>();

    for (const order of n.asks) {
      const remainingQty = order.quantity - order.filledQuantity;

      askLevels.set(
        order.price,
        (askLevels.get(order.price) || 0) + remainingQty
      );
    }
    
    const finalBids = Array.from(bidLevels.entries()).map(
      ([price , count]) => ({
        price , 
        count ,
      })
    )
    const finalAsks = Array.from(askLevels.entries()).map(
      ([price , count]) =>({
        price , 
        count ,
      })
    )
    const ans = {
      bids: finalBids,
      asks: finalAsks
    };

    return ans;
  }
}
