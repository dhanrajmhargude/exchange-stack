import type {
  Depth,
  Fill,
} from "../types/common-types";

import type { PerpsOrder, PerpsOrderBook , PerpsPosition } from "../types/perps-exchange-store-types";

import { BalanceStore, balanceStore } from "./balance-store";
import { randomUUID } from "crypto";

class PerpsExchangeStore {

    private static readonly PERPS_MARKETS = [
        "BTC_USD",
    ];
    
    private static readonly Perp_Assest = new Set<string>(
        // map= array of arrays
    // flatmap = array of array ko flattened krdo
    // i.e. [[1,2],[3,4]] => [1,2,3,4]
        this.PERPS_MARKETS.flatMap((m) => m.split("_"))
    )
    
    private perpsOrderBooks = new Map <string , PerpsOrderBook>();
    private perpsOrders = new Map<string, PerpsOrder>();
    private perpsPosition = new Map< string , Map<string, PerpsPosition>>();
    private initialPerpsOrderBookAndPosition():void{
        
        for (const market of PerpsExchangeStore.PERPS_MARKETS) {
            this.perpsOrderBooks.set(market, { bids: [], asks: [] });
            this.perpsPosition.set(market, new Map<string, PerpsPosition>());
        }
    }
    constructor(private balanceStore : BalanceStore){
        this.initialPerpsOrderBookAndPosition();
    }

    private calculateLiquidationPrice(
        side : "LONG" | "SHORT",
        entryPrice : number,
        leverage : number ,
    ):number{
        //basic liquidatin calculation withoutt considdering the funding , fees etc
        if(side === "LONG"){
            return entryPrice * (1-1/leverage)
        }else{
            return entryPrice * (1+1/leverage)
        }
    }

    private calculateRealizedPnl(
        position: PerpsPosition,
        exitPrice: number,
        quantity: number,
    ): number {
        if (position.side === "LONG") {
            return (exitPrice - position.entryPrice) * quantity;
        } else {
            return (position.entryPrice - exitPrice) * quantity;
        }
    }
    
    private updatePositionFromFill(order : PerpsOrder , fillPrice : number , filledQuantity : number): void {
        
        if (!Number.isFinite(filledQuantity) || filledQuantity <= 0) {
            throw new Error("Invalid filled quantity");
        }
        const positionMap = this.perpsPosition.get(order.market!);
        if (!positionMap) {
            throw new Error("position market not found");
        }
        const quote = order.market.split("_")[1]!;
        const existingPosition = positionMap?.get(order.userId);
        const fillSide : "LONG" | "SHORT" = order.side === "buy" ? "LONG" :"SHORT";
        const priceForMargin = Math.min(order.lockedPricePerUnit, fillPrice);

        const addedMargin  = (priceForMargin * filledQuantity)/order.leverage;

        //Exisiting Position nhiy hai no position as of now 
        if(!existingPosition){
            const newPos: PerpsPosition = {
                positionId: randomUUID(),
                userId: order.userId,
                market: order.market,
                side: fillSide,
                size: filledQuantity,
                leverage: order.leverage,
                entryPrice: fillPrice,
                margin: addedMargin,
                liquidationPrice: this.calculateLiquidationPrice(
                fillSide,
                fillPrice,
                order.leverage,
                ),
                status: "OPEN",
                timestamp: Date.now(),
            };

            positionMap.set(order.userId, newPos);
            return;
        }

        //same side increase 
        if(existingPosition.side === fillSide){
            const newSize = existingPosition.size + filledQuantity;
            const weightAverage = 
            ( existingPosition.size * existingPosition.entryPrice + fillPrice * filledQuantity) / newSize;
            existingPosition.entryPrice = weightAverage;
            existingPosition.size = newSize;
            existingPosition.margin += addedMargin;

            existingPosition.liquidationPrice = this.calculateLiquidationPrice(
                existingPosition.side,
                weightAverage,
                existingPosition.leverage,
            );
            return ;
        }

        //opposite side (reduce/close/flip)
        //1) Case :- partial close incoming opposite-side fill is smaller than the existing position.
        
        if(filledQuantity < existingPosition.size){
            const realizedPnl = this.calculateRealizedPnl(
                existingPosition,
                fillPrice,
                filledQuantity,
            );
            const remainingSize =  existingPosition.size - filledQuantity;
            const releasedMargin = existingPosition.margin * ( filledQuantity / existingPosition.size );
            const net = Math.max(0, releasedMargin + realizedPnl);
            
            existingPosition.margin -= releasedMargin;
            existingPosition.size  = remainingSize;

            existingPosition.liquidationPrice = this.calculateLiquidationPrice(
                existingPosition.side,
                existingPosition.entryPrice,
                existingPosition.leverage,
            )
            this.balanceStore.deductlocked(
                order.userId,
                quote,
                releasedMargin,
            );
            
            if (net > 0) {
                this.balanceStore.credit(
                    order.userId,
                    quote,
                    net,
                );
            }
            if (addedMargin > 0) {
                this.balanceStore.unlock(
                    order.userId,
                    quote,
                    addedMargin,
                );
            }                    
            return;
        }

        //2) Case :- full close 

        if(filledQuantity === existingPosition.size){
            const realizedPnl = this.calculateRealizedPnl(
                existingPosition,
                fillPrice,
                existingPosition.size,
            );
            const releasedMargin = existingPosition.margin;
            const net = Math.max(0, releasedMargin + realizedPnl);
            this.balanceStore.deductlocked(
                order.userId,
                quote,
                releasedMargin,
            );

            if (net > 0) {
                this.balanceStore.credit(
                    order.userId,
                    quote,
                    net,
                );
            }

            if (addedMargin > 0) {
                this.balanceStore.unlock(
                    order.userId,
                    quote,
                    addedMargin,
                );
            }
            existingPosition.status = "CLOSED";
            existingPosition.size = 0; 
            
            positionMap.delete(order.userId);
            return ;
        }

        //3) Case :- flip position 

        if(filledQuantity > existingPosition.size){
            const closingQty = existingPosition.size;
            const realizedPnl = this.calculateRealizedPnl(
                existingPosition,
                fillPrice,
                closingQty,
            );
            const leftOverQty = filledQuantity - existingPosition.size;
            const releasedMargin = existingPosition.margin;
            const net = Math.max(0, releasedMargin + realizedPnl);

            this.balanceStore.deductlocked(
                order.userId,
                quote,
                releasedMargin,
            );

            if (net > 0) {
                this.balanceStore.credit(
                    order.userId,
                    quote,
                    net,
                );
            }

            const closingPortionMargin =
                (priceForMargin * closingQty) / order.leverage;

            if (closingPortionMargin > 0) {
                this.balanceStore.unlock(
                    order.userId,
                    quote,
                    closingPortionMargin,
                );
            }

            positionMap.delete(order.userId);

            // open fresh opposite position
            const flippedPos: PerpsPosition = {
                positionId: randomUUID(),
                userId: order.userId,
                market: order.market,
                side: fillSide,
                size: leftOverQty,
                leverage: order.leverage,
                entryPrice: fillPrice,
                margin: (priceForMargin * leftOverQty) / order.leverage,

                liquidationPrice: this.calculateLiquidationPrice(
                    fillSide,
                    fillPrice,
                    order.leverage,
                ),

                status: "OPEN",
                timestamp: Date.now(),
            };
            positionMap.set(order.userId , flippedPos);
            return ;
        }
        throw new Error("Invalid filled quantity for position update");
    }

    private openOrUpdatePosition(
        takerOrder: PerpsOrder,
        makerOrder: PerpsOrder,
        fill: Fill,
    ) {
        // update position for taker and maker
        this.updatePositionFromFill(
            takerOrder,
            fill.price,
            fill.quantity
        );

        this.updatePositionFromFill(
            makerOrder,
            fill.price,
            fill.quantity
        );
    }

    public checkAndLiquidate(market: string, markPrice: number) {
        const toLiquidate: PerpsPosition[] = [];
        const posMap = this.perpsPosition.get(market);
        if (!posMap) {
            throw new Error("Market not found");
        }
        for (const pos of posMap!.values()) {
            if(pos.side === "LONG"){
                if(markPrice <= pos.liquidationPrice){
                    toLiquidate.push(pos);
                }
            }else{
                if(markPrice >= pos.liquidationPrice){
                    toLiquidate.push(pos);
                }
            }
        }
        for (const pos of toLiquidate){
            pos.status = "LIQUIDATED";
            pos.size = 0;
            this.balanceStore.unlock(pos.userId , "USD" , pos.margin)
            pos.margin = 0 ;
            posMap!.delete(pos.userId);
        }
    }
    private checksForCreateOrder(
        input: Omit<
        PerpsOrder,
        | "orderId"
        | "filledQuantity"
        | "lockedPricePerUnit"
        | "fills"
        | "status"
        | "timestamp"
        | "avgPrice"
        >,
    ): void {
    // check if market is valid
    // TODO: switch MARKETS to a Set for O(1) lookup — currently O(n) per validation call
        if (!PerpsExchangeStore.PERPS_MARKETS.includes(input.market)) {
            throw new Error("invalid market");
        }
        if (input.leverage <= 0) {  
            throw new Error("leverage should be greater than 0");
        }
        if (input.quantity <= 0) {
            throw new Error("quantity should be greater than 0");
        }
        if (input.price <= 0) {
            throw new Error("price should be greater than 0");
        }
        if(input.side !== "buy" && input.side !== "sell"){
            throw new Error("side should be either buy or sell");
        }
        if(input.orderType !== "limit" && input.orderType !== "market"){
            throw new Error("order type should be either limit or market");
        }
    }

    createPerpsOrder(
        input: Omit<
            PerpsOrder,
            | "orderId"
            | "filledQuantity"
            | "lockedPricePerUnit"
            | "fills"
            | "status"
            | "timestamp"
            | "avgPrice"
        >,
    ): PerpsOrder {
        this.checksForCreateOrder(input);
        const base = input.market.split("_")[0]!;
        const quote = input.market.split("_")[1]!;

        if(!base || !quote){
            throw new Error ("invalid input")
        }

        const requiredMargin  = (input.price * input.quantity)/(input.leverage);
        const currentBalance =  this.balanceStore.getBalance(input.userId).get(quote);
        if (currentBalance === undefined || currentBalance < requiredMargin) {
            throw new Error("not enough balance to place order");
        }
        
        let orderId = randomUUID();
        
        while (this.perpsOrders.has(orderId)) {
            orderId = randomUUID();
        }

        const order: PerpsOrder = {
            ...input,
            orderId,
            filledQuantity: 0,
            lockedPricePerUnit: input.price,
            fills: [],
            status: "OPEN",
            timestamp: Date.now(),
            avgPrice: 0,
        };
        this.balanceStore.lock(
            input.userId,
            input.market.split("_")[1]!,
            requiredMargin,
        );
        this.perpsOrders.set(orderId, order);
        const oppositeSide = input.side === "buy" ? "asks" : "bids";
        const ob = this.perpsOrderBooks.get(input.market) || { bids: [], asks: [] };
        const toIterate = ob[oppositeSide];
        let matched = true;
        
        while (toIterate.length > 0 &&  order.filledQuantity < order.quantity && matched){
            const bestOppositeOrder = toIterate[0]!;
            if(input.orderType === "market"){
                matched = true
            }else{
                matched =
                input.side === "buy"
                ? order.price >= bestOppositeOrder.price
                : order.price <= bestOppositeOrder.price;
            }
            
            if(matched){
                
                const fillQty = Math.min(
                    order.quantity - order.filledQuantity,
                    bestOppositeOrder.quantity - bestOppositeOrder.filledQuantity,
                )
                
                const fillPrice = bestOppositeOrder.price;
                
                const fill : Fill = {
                    makerOrderId: bestOppositeOrder.orderId,
                    takerOrderId: order.orderId,
                    price: fillPrice,
                    quantity: fillQty,
                    timestamp: Date.now(),
                } 
                order.filledQuantity += fillQty;
                bestOppositeOrder.filledQuantity += fillQty;
                order.fills.push(fill);
                bestOppositeOrder.fills.push(fill);
                order.avgPrice = (order.avgPrice * (order.filledQuantity - fillQty) + fillPrice * fillQty) / order.filledQuantity;
                if (input.orderType === "limit" && input.side === "buy") {
                    const deltaUnlock = ((input.price - fillPrice) * fillQty) / input.leverage;
                    this.balanceStore.unlock(order.userId, quote, deltaUnlock);
                }else if (input.orderType === "limit" && input.side === "sell"){
                    const deltaUnlock = ((fillPrice - input.price) * fillQty) / input.leverage;
                    this.balanceStore.unlock(order.userId, quote, deltaUnlock);
                }

                this.openOrUpdatePosition(order, bestOppositeOrder, fill);
                if (bestOppositeOrder.filledQuantity === bestOppositeOrder.quantity) {
                    bestOppositeOrder.status = "FILLED";
                    toIterate.shift();
                } else {
                    bestOppositeOrder.status = "PARTIALLY_FILLED";
                }
            }
        }
        if (order.filledQuantity === order.quantity) {
            order.status = "FILLED";
        }else if (order.filledQuantity > 0){

            if (order.orderType === "market") {
                order.status = "PARTIALLY_CANCELLED";
                const amountToUnlock = ((order.quantity - order.filledQuantity) * order.price) / order.leverage;
                this.balanceStore.unlock(order.userId, quote, amountToUnlock);
            } else {
                order.status = "PARTIALLY_FILLED";
                ob[input.side === "buy" ? "bids" : "asks"].push(order);
                 ob[input.side === "buy" ? "bids" : "asks"].sort((a, b) => {
                    if (a.price === b.price) {
                        return a.timestamp - b.timestamp;
                    }
                    return input.side === "buy" ? b.price - a.price : a.price - b.price;
                });
            }
        }else{
            //order.filledQuantity === 0
            if (order.orderType === "limit") {
                ob[input.side === "buy" ? "bids" : "asks"].push(order);
                ob[input.side === "buy" ? "bids" : "asks"].sort((a, b) => {
                if (a.price === b.price) {
                    // check based on timestamp for same price orders (FIFO)
                    return a.timestamp - b.timestamp;
                }
                return input.side === "buy" ? b.price - a.price : a.price - b.price;
                });
            } else {
                // market order with 0 fills means it didn't match with any order in the book, so we cancel it and unlock the margin
                order.status = "CANCELLED";
                this.balanceStore.unlock(order.userId, quote, requiredMargin);
            }
        }
        return order;
    }

    cancelPerpsOrder(_market: string, orderId: string): PerpsOrder {
        const order = this.perpsOrders.get(orderId);
        if(!order){
            throw new Error ("order not found ")
        } 
        if(order.status === "FILLED" || order.status === "PARTIALLY_CANCELLED" || order.status === "CANCELLED"){
            throw new Error(`order cannot be cancelled (status: ${order.status})`);
        }
        const side  = order.side;
        const ob  = this.perpsOrderBooks.get(order.market)

        if(!ob){
            throw new Error("market not found");
        }
        const inOrderBookSideArray = side === "buy" ? ob?.bids : ob?.asks;
        const index = inOrderBookSideArray?.findIndex((o) => o.orderId === orderId);

        if (index === -1 || index === undefined) {
            throw new Error("order not found in order book");
        }
        
        inOrderBookSideArray!.splice(index!, 1);
        
        if (order.filledQuantity === 0) {
            order.status = "CANCELLED";
        } else {
            order.status = "PARTIALLY_CANCELLED";
        }

        const pp = this.perpsPosition.get(order.market)?.get(order.userId);
        
        if(!pp && order.filledQuantity>0){
            throw new Error("position not found for order");
        }
        //compute the unfilled margin back and unlock it
        const unfilledQty = order.quantity - order.filledQuantity;
        const unfilledMargin = (order.price * unfilledQty)/order.leverage;
        this.balanceStore.unlock(order.userId, order.market.split("_")[1]!, unfilledMargin);
        return order;
    } 

    getPerpsOrder(orderId: string  , userId: string) : unknown {
        const order = this.perpsOrders.get(orderId);
        if (!order) {
            throw new Error("order not found!");
        }
        return order;
    }

    getDepth(market: string): Depth {
        if (!PerpsExchangeStore.PERPS_MARKETS.includes(market)) {
            throw new Error("invalid perps market");
        }
        const m = this.perpsOrderBooks.get(market);
        if (!m) {
            throw new Error("order book not found");
        }
        
        const bidLevels = new Map<number, number>();
        for (const order of m.bids) {
        // atleast bids=[]
            const remainingQty = order.quantity - order.filledQuantity;
            bidLevels.set(
                order.price,
                (bidLevels.get(order.price) || 0) + remainingQty,
            );
        }
        const askLevels = new Map<number, number>();
        for (const order of m?.asks!) {
        // atleast bids=[]
            const remainingQty = order.quantity - order.filledQuantity;

            askLevels.set(
                order.price,
                (askLevels.get(order.price) || 0) + remainingQty,
            );
        }
        const finalBids = Array.from(bidLevels.entries()).map(([price, count]) => ({
            price,
            count,
        }));
        const finalAsks = Array.from(askLevels.entries()).map(([price, count]) => ({
            price,
            count,
        }));
        const ans = { bids: finalBids, asks: finalAsks };
        return ans;
    }
    //getPosition(userId, market) — a user's open position in a specific market

    getPosition(userId: string, market: string) {
        if (!PerpsExchangeStore.PERPS_MARKETS.includes(market)) {
            throw new Error("invalid perps market");
        }
        const m = this.perpsPosition.get(market);
        const position = m?.get(userId);
        if (!position || position.status !== "OPEN") {
            throw new Error(`no position found in market ${market} for user ${userId}`,);
        }
        return position;
    }
    // getUserPositions(userId) — all positions across all perps markets for a user

    getUserBalance(userId : string ){
        const m = this.balanceStore.getBalance(userId);
        // return m;  as map is not serializable(bcoz => ) we need to convert it to object
        return m;
    }

    getUserPosition(userId: string) {
        let positions: PerpsPosition[] = [];
        for (const market of PerpsExchangeStore.PERPS_MARKETS) {
            const m = this.perpsPosition.get(market);
            const position = m?.get(userId);
            if (position && position.status === "OPEN") {
                positions.push(position);
            }
        }
        return positions;
    }

}
export const perpsExchangeStore = new PerpsExchangeStore(balanceStore);