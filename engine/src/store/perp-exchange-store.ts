import type { Depth, Fill } from "../types/common-types";

import type {
    PerpsOrder,
    PerpsOrderBook,
    PerpsPosition,
} from "../types/perps-exchange-store-types";

import { randomUUID } from "crypto";

import { balanceStore, BalanceStore } from "./balance-store";

type CreatePerpsOrderInput = Omit<
    PerpsOrder,
    | "orderId"
    | "filledQuantity"
    | "lockedPricePerUnit"
    | "fills"
    | "status"
    | "timestamp"
    | "avgPrice"
    | "reduceOnly"
> & {
    reduceOnly?: boolean;
};

export class PerpsExchangeStore {

    private static readonly PERPS_MARKETS = [
        "BTC_USD",
    ];

    private static readonly MAX_LEVERAGE = 125;

    private perpsOrderBooks = new Map<string, PerpsOrderBook>();

    private perpsOrders = new Map<string, PerpsOrder>();

    private perpsPosition = new Map<
        string,
        Map<string, PerpsPosition>
    >();

    constructor(private balanceStore: BalanceStore) {
        this.initializePerpsOrderBooksAndPositions();
    }

    private initializePerpsOrderBooksAndPositions(): void {
        for (const market of PerpsExchangeStore.PERPS_MARKETS) {
            this.perpsOrderBooks.set(market, {
                bids: [],
                asks: [],
            });

            this.perpsPosition.set(
                market,
                new Map<string, PerpsPosition>(),
            );
        }
    }

    private calculateLiquidationPrice(
        side: "LONG" | "SHORT",
        entryPrice: number,
        leverage: number,
    ): number {
        if (side === "LONG") {
            return entryPrice * (1 - 1 / leverage);
        }

        return entryPrice * (1 + 1 / leverage);
    }

    private calculateRealizedPnl(
        position: PerpsPosition,
        exitPrice: number,
        quantity: number,
    ): number {
        if (position.side === "LONG") {
            return (exitPrice - position.entryPrice) * quantity;
        }

        return (position.entryPrice - exitPrice) * quantity;
    }

    private settlePosition(
        userId: string,
        quote: string,
        releasedMargin: number,
        realizedPnl: number,
    ): void {
        if (releasedMargin > 0) {
            this.balanceStore.deductlocked(
                userId,
                quote,
                releasedMargin,
            );
        }

        const net = Math.max(0, releasedMargin + realizedPnl);

        if (net > 0) {
            this.balanceStore.credit(
                userId,
                quote,
                net,
            );
        }
    }

    private reconcileFillMargin(
        order: PerpsOrder,
        fillPrice: number,
        fillQuantity: number,
    ): void {
        if (order.reduceOnly) {
            return;
        }

        const quote = order.market.split("_")[1]!;

        const reservedMargin =
            (order.lockedPricePerUnit * fillQuantity) /
            order.leverage;

        const actualMargin =
            (fillPrice * fillQuantity) /
            order.leverage;

        const delta = reservedMargin - actualMargin;

        if (delta > 1e-10) {
            this.balanceStore.unlock(
                order.userId,
                quote,
                delta,
            );
        } else if (delta < -1e-10) {
            this.balanceStore.lock(
                order.userId,
                quote,
                Math.abs(delta),
            );
        }
    }

    private getReduceOnlyAvailableQty(
        order: PerpsOrder,
    ): number {
        if (!order.reduceOnly) {
            return Number.POSITIVE_INFINITY;
        }

        const position = this.perpsPosition
            .get(order.market)
            ?.get(order.userId);

        if (!position || position.status !== "OPEN") {
            return 0;
        }

        const orderSide =
            order.side === "buy" ? "LONG" : "SHORT";

        if (position.side === orderSide) {
            return 0;
        }

        let otherPendingQty = 0;

        for (const other of this.perpsOrders.values()) {
            if (
                other.orderId === order.orderId ||
                other.userId !== order.userId ||
                other.market !== order.market ||
                other.side !== order.side ||
                !other.reduceOnly
            ) {
                continue;
            }

            if (
                other.status === "OPEN" ||
                other.status === "PARTIALLY_FILLED"
            ) {
                otherPendingQty +=
                    other.quantity - other.filledQuantity;
            }
        }

        return Math.max(
            0,
            position.size - otherPendingQty,
        );
    }

    private validateReduceOnlyFill(
        order: PerpsOrder,
        fillQuantity: number,
    ): void {
        if (!order.reduceOnly) {
            return;
        }

        const position = this.perpsPosition
            .get(order.market)
            ?.get(order.userId);

        if (!position || position.status !== "OPEN") {
            throw new Error("reduce-only position not found");
        }

        const orderSide =
            order.side === "buy" ? "LONG" : "SHORT";

        if (position.side === orderSide) {
            throw new Error("reduce-only cannot increase position");
        }

        const availableQty =
            this.getReduceOnlyAvailableQty(order);

        if (fillQuantity > availableQty) {
            throw new Error(
                "reduce-only fill exceeds available position",
            );
        }
    }

    private updatePositionFromFill(
        order: PerpsOrder,
        fillPrice: number,
        filledQuantity: number,
    ): void {
        if (
            !Number.isFinite(fillPrice) ||
            fillPrice <= 0 ||
            !Number.isFinite(filledQuantity) ||
            filledQuantity <= 0
        ) {
            throw new Error("Invalid fill information");
        }

        const positionMap = this.perpsPosition.get(order.market);

        if (!positionMap) {
            throw new Error("position market not found");
        }

        const existingPosition = positionMap.get(order.userId);

        const fillSide: "LONG" | "SHORT" =
            order.side === "buy" ? "LONG" : "SHORT";

        const quote = order.market.split("_")[1]!;

        if (order.reduceOnly) {
            this.validateReduceOnlyFill(
                order,
                filledQuantity,
            );
        }

        const addedMargin = order.reduceOnly
            ? 0
            : (fillPrice * filledQuantity) / order.leverage;

        if (!existingPosition) {
            if (order.reduceOnly) {
                throw new Error("reduce-only cannot open a position");
            }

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

        if (existingPosition.side === fillSide) {
            if (order.reduceOnly) {
                throw new Error("reduce-only cannot increase a position");
            }

            const newSize =
                existingPosition.size + filledQuantity;

            const weightedAverage = (
                existingPosition.size * existingPosition.entryPrice +
                fillPrice * filledQuantity
            ) / newSize;

            existingPosition.entryPrice = weightedAverage;
            existingPosition.size = newSize;
            existingPosition.margin += addedMargin;

            existingPosition.liquidationPrice =
                this.calculateLiquidationPrice(
                    existingPosition.side,
                    weightedAverage,
                    existingPosition.leverage,
                );

            return;
        }

        if (filledQuantity < existingPosition.size) {
            const releasedMargin =
                existingPosition.margin *
                (filledQuantity / existingPosition.size);

            const realizedPnl = this.calculateRealizedPnl(
                existingPosition,
                fillPrice,
                filledQuantity,
            );

            existingPosition.margin -= releasedMargin;
            existingPosition.size -= filledQuantity;

            existingPosition.liquidationPrice =
                this.calculateLiquidationPrice(
                    existingPosition.side,
                    existingPosition.entryPrice,
                    existingPosition.leverage,
                );

            this.settlePosition(
                order.userId,
                quote,
                releasedMargin,
                realizedPnl,
            );

            if (addedMargin > 0) {
                this.balanceStore.unlock(
                    order.userId,
                    quote,
                    addedMargin,
                );
            }

            return;
        }

        if (filledQuantity === existingPosition.size) {
            const releasedMargin = existingPosition.margin;

            const realizedPnl = this.calculateRealizedPnl(
                existingPosition,
                fillPrice,
                existingPosition.size,
            );

            this.settlePosition(
                order.userId,
                quote,
                releasedMargin,
                realizedPnl,
            );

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

            return;
        }

        if (filledQuantity > existingPosition.size) {
            if (order.reduceOnly) {
                throw new Error("reduce-only cannot flip a position");
            }

            const closingQty = existingPosition.size;

            const realizedPnl = this.calculateRealizedPnl(
                existingPosition,
                fillPrice,
                closingQty,
            );

            const releasedMargin = existingPosition.margin;

            this.settlePosition(
                order.userId,
                quote,
                releasedMargin,
                realizedPnl,
            );

            const closingPortionMargin =
                (fillPrice * closingQty) / order.leverage;

            if (closingPortionMargin > 0) {
                this.balanceStore.unlock(
                    order.userId,
                    quote,
                    closingPortionMargin,
                );
            }

            positionMap.delete(order.userId);

            const leftOverQty =
                filledQuantity - closingQty;

            const flippedMargin =
                (fillPrice * leftOverQty) / order.leverage;

            const flippedPos: PerpsPosition = {
                positionId: randomUUID(),
                userId: order.userId,
                market: order.market,
                side: fillSide,
                size: leftOverQty,
                leverage: order.leverage,
                entryPrice: fillPrice,
                margin: flippedMargin,
                liquidationPrice: this.calculateLiquidationPrice(
                    fillSide,
                    fillPrice,
                    order.leverage,
                ),
                status: "OPEN",
                timestamp: Date.now(),
            };

            positionMap.set(order.userId, flippedPos);

            return;
        }

        throw new Error("Invalid position update");
    }

    private openOrUpdatePosition(
        takerOrder: PerpsOrder,
        makerOrder: PerpsOrder,
        fill: Fill,
    ): void {
        this.validateReduceOnlyFill(
            takerOrder,
            fill.quantity,
        );

        this.validateReduceOnlyFill(
            makerOrder,
            fill.quantity,
        );

        this.reconcileFillMargin(
            takerOrder,
            fill.price,
            fill.quantity,
        );

        this.reconcileFillMargin(
            makerOrder,
            fill.price,
            fill.quantity,
        );

        this.updatePositionFromFill(
            takerOrder,
            fill.price,
            fill.quantity,
        );

        this.updatePositionFromFill(
            makerOrder,
            fill.price,
            fill.quantity,
        );
    }

    private addOrderToBook(
        order: PerpsOrder,
        orderBook: PerpsOrderBook,
    ): void {
        const side =
            order.side === "buy" ? "bids" : "asks";

        const orders = orderBook[side];

        orders.push(order);

        orders.sort((a, b) => {
            if (a.price === b.price) {
                return a.timestamp - b.timestamp;
            }

            return order.side === "buy"
                ? b.price - a.price
                : a.price - b.price;
        });
    }

    private releaseUnfilledOrderMargin(
        order: PerpsOrder,
    ): void {
        if (order.reduceOnly) {
            return;
        }

        const unfilledQty =
            order.quantity - order.filledQuantity;

        if (unfilledQty <= 0) {
            return;
        }

        const quote = order.market.split("_")[1]!;

        const unfilledMargin =
            (order.lockedPricePerUnit * unfilledQty) /
            order.leverage;

        if (unfilledMargin > 0) {
            this.balanceStore.unlock(
                order.userId,
                quote,
                unfilledMargin,
            );
        }
    }

    public checkAndLiquidate(
        market: string,
        markPrice: number,
    ): void {
        if (!PerpsExchangeStore.PERPS_MARKETS.includes(market)) {
            throw new Error("invalid market");
        }

        if (!Number.isFinite(markPrice) || markPrice <= 0) {
            throw new Error("invalid mark price");
        }

        const posMap = this.perpsPosition.get(market);

        if (!posMap) {
            throw new Error("position market not found");
        }

        const toLiquidate: PerpsPosition[] = [];

        for (const pos of posMap.values()) {
            if (pos.side === "LONG") {
                if (markPrice <= pos.liquidationPrice) {
                    toLiquidate.push(pos);
                }
            } else {
                if (markPrice >= pos.liquidationPrice) {
                    toLiquidate.push(pos);
                }
            }
        }

        const quote = market.split("_")[1]!;

        for (const pos of toLiquidate) {
            for (const order of this.perpsOrders.values()) {
                if (
                    order.userId !== pos.userId ||
                    order.market !== market ||
                    (
                        order.status !== "OPEN" &&
                        order.status !== "PARTIALLY_FILLED"
                    )
                ) {
                    continue;
                }

                const book = this.perpsOrderBooks.get(market);

                if (book) {
                    const orders =
                        order.side === "buy"
                            ? book.bids
                            : book.asks;

                    const index = orders.findIndex(
                        (o) => o.orderId === order.orderId,
                    );

                    if (index !== -1) {
                        orders.splice(index, 1);
                    }
                }

                this.releaseUnfilledOrderMargin(order);

                order.status =
                    order.filledQuantity > 0
                        ? "PARTIALLY_CANCELLED"
                        : "CANCELLED";
            }

            pos.status = "LIQUIDATED";
            pos.size = 0;

            const lockedAmount =
                this.balanceStore.getLocked(pos.userId).get(quote) ?? 0;

            const amountToSeize = Math.min(
                pos.margin,
                lockedAmount,
            );

            if (amountToSeize > 0) {
                this.balanceStore.deductlocked(
                    pos.userId,
                    quote,
                    amountToSeize,
                );
            }

            pos.margin = 0;

            posMap.delete(pos.userId);
        }
    }

    private checksForCreateOrder(
        input: CreatePerpsOrderInput,
    ): void {
        if (!PerpsExchangeStore.PERPS_MARKETS.includes(input.market)) {
            throw new Error("invalid market");
        }

        if (
            !Number.isFinite(input.leverage) ||
            input.leverage <= 0 ||
            input.leverage > PerpsExchangeStore.MAX_LEVERAGE
        ) {
            throw new Error(
                `leverage must be between 1 and ${PerpsExchangeStore.MAX_LEVERAGE}`,
            );
        }

        if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
            throw new Error("quantity should be greater than 0");
        }

        if (!Number.isFinite(input.price) || input.price <= 0) {
            throw new Error("price should be greater than 0");
        }

        if (input.side !== "buy" && input.side !== "sell") {
            throw new Error("invalid order side");
        }

        if (
            input.orderType !== "limit" &&
            input.orderType !== "market"
        ) {
            throw new Error("invalid order type");
        }

        if (input.reduceOnly) {
            const existingPosition = this.perpsPosition
                .get(input.market)
                ?.get(input.userId);

            const orderSide =
                input.side === "buy" ? "LONG" : "SHORT";

            if (
                !existingPosition ||
                existingPosition.status !== "OPEN" ||
                existingPosition.side === orderSide
            ) {
                throw new Error(
                    "reduce-only requires an existing position on the opposite side",
                );
            }

            const pendingReduceOnlyQty = [
                ...this.perpsOrders.values(),
            ]
                .filter((order) =>
                    order.userId === input.userId &&
                    order.market === input.market &&
                    order.side === input.side &&
                    order.reduceOnly &&
                    (
                        order.status === "OPEN" ||
                        order.status === "PARTIALLY_FILLED"
                    )
                )
                .reduce(
                    (total, order) =>
                        total + order.quantity - order.filledQuantity,
                    0,
                );

            if (
                input.quantity + pendingReduceOnlyQty >
                existingPosition.size
            ) {
                throw new Error(
                    "reduce-only quantity exceeds available position size",
                );
            }
        }
    }

    public createPerpsOrder(
        input: CreatePerpsOrderInput,
    ): PerpsOrder {
        this.checksForCreateOrder(input);

        const quote = input.market.split("_")[1]!;

        const ob = this.perpsOrderBooks.get(input.market);

        if (!ob) {
            throw new Error("order book not found");
        }

        const reduceOnly = input.reduceOnly ?? false;

        let lockedPricePerUnit: number;

        if (reduceOnly) {
            lockedPricePerUnit = 0;
        } else if (
            input.orderType === "market" &&
            input.side === "sell"
        ) {
            lockedPricePerUnit =
                ob.bids[0]?.price ?? input.price;
        } else {
            lockedPricePerUnit = input.price;
        }

        const requiredMargin = reduceOnly
            ? 0
            : (lockedPricePerUnit * input.quantity) /
                input.leverage;

        if (!reduceOnly) {
            const currentBalance = this.balanceStore
                .getBalance(input.userId)
                .get(quote);

            if (
                currentBalance === undefined ||
                currentBalance < requiredMargin
            ) {
                throw new Error("not enough balance to place order");
            }
        }

        let orderId = randomUUID();

        while (this.perpsOrders.has(orderId)) {
            orderId = randomUUID();
        }

        const order: PerpsOrder = {
            ...input,
            orderId,
            filledQuantity: 0,
            lockedPricePerUnit,
            reduceOnly,
            fills: [],
            status: "OPEN",
            timestamp: Date.now(),
            avgPrice: 0,
        };

        if (requiredMargin > 0) {
            this.balanceStore.lock(
                input.userId,
                quote,
                requiredMargin,
            );
        }

        this.perpsOrders.set(orderId, order);

        const oppositeSide =
            input.side === "buy" ? "asks" : "bids";

        const toIterate = ob[oppositeSide];

        let selfTradePrevented = false;
        let takerReduceOnlyInvalid = false;

        while (
            toIterate.length > 0 &&
            order.filledQuantity < order.quantity
        ) {
            const bestOppositeOrder = toIterate[0]!;

            if (
                bestOppositeOrder.status !== "OPEN" &&
                bestOppositeOrder.status !== "PARTIALLY_FILLED"
            ) {
                toIterate.shift();
                continue;
            }

            if (bestOppositeOrder.userId === order.userId) {
                selfTradePrevented = true;
                break;
            }

            const matched =
                input.side === "buy"
                    ? order.price >= bestOppositeOrder.price
                    : order.price <= bestOppositeOrder.price;

            if (!matched) {
                break;
            }

            const takerRemaining =
                order.quantity - order.filledQuantity;

            const makerRemaining =
                bestOppositeOrder.quantity -
                bestOppositeOrder.filledQuantity;

            const requestedFillQty = Math.min(
                takerRemaining,
                makerRemaining,
            );

            let fillQty = requestedFillQty;

            if (order.reduceOnly) {
                const availableQty =
                    this.getReduceOnlyAvailableQty(order);

                if (availableQty <= 0) {
                    takerReduceOnlyInvalid = true;
                    break;
                }

                fillQty = Math.min(
                    fillQty,
                    availableQty,
                );
            }

            if (bestOppositeOrder.reduceOnly) {
                const makerAvailableQty =
                    this.getReduceOnlyAvailableQty(
                        bestOppositeOrder,
                    );

                if (makerAvailableQty <= 0) {
                    bestOppositeOrder.status =
                        bestOppositeOrder.filledQuantity > 0
                            ? "PARTIALLY_CANCELLED"
                            : "CANCELLED";

                    toIterate.shift();
                    continue;
                }

                fillQty = Math.min(
                    fillQty,
                    makerAvailableQty,
                );
            }

            if (fillQty <= 0) {
                break;
            }

            const fillPrice = bestOppositeOrder.price;

            const fill: Fill = {
                makerOrderId: bestOppositeOrder.orderId,
                takerOrderId: order.orderId,
                price: fillPrice,
                quantity: fillQty,
                timestamp: Date.now(),
            };

            this.openOrUpdatePosition(
                order,
                bestOppositeOrder,
                fill,
            );

            const previousTakerFilled =
                order.filledQuantity;

            const previousMakerFilled =
                bestOppositeOrder.filledQuantity;

            order.filledQuantity += fillQty;
            bestOppositeOrder.filledQuantity += fillQty;

            order.fills.push(fill);
            bestOppositeOrder.fills.push(fill);

            order.avgPrice = (
                order.avgPrice * previousTakerFilled +
                fillPrice * fillQty
            ) / order.filledQuantity;

            bestOppositeOrder.avgPrice = (
                bestOppositeOrder.avgPrice * previousMakerFilled +
                fillPrice * fillQty
            ) / bestOppositeOrder.filledQuantity;

            if (
                bestOppositeOrder.filledQuantity ===
                bestOppositeOrder.quantity
            ) {
                bestOppositeOrder.status = "FILLED";
                toIterate.shift();
            } else {
                const makerRemainingQty =
                    bestOppositeOrder.quantity -
                    bestOppositeOrder.filledQuantity;

                const makerAvailableQty =
                    this.getReduceOnlyAvailableQty(
                        bestOppositeOrder,
                    );

                if (
                    bestOppositeOrder.reduceOnly &&
                    makerRemainingQty > makerAvailableQty
                ) {
                    bestOppositeOrder.status =
                        "PARTIALLY_CANCELLED";

                    toIterate.shift();
                } else {
                    bestOppositeOrder.status =
                        "PARTIALLY_FILLED";
                }
            }

            if (order.reduceOnly) {
                const remainingQty =
                    order.quantity - order.filledQuantity;

                const availableQty =
                    this.getReduceOnlyAvailableQty(order);

                if (remainingQty > availableQty) {
                    takerReduceOnlyInvalid = true;
                    break;
                }
            }
        }

        const remainingQty =
            order.quantity - order.filledQuantity;

        if (order.filledQuantity === order.quantity) {
            order.status = "FILLED";
        } else {
            const reduceOnlyRemainderInvalid =
                order.reduceOnly &&
                remainingQty >
                    this.getReduceOnlyAvailableQty(order);

            const shouldCancelRemainder =
                input.orderType === "market" ||
                selfTradePrevented ||
                takerReduceOnlyInvalid ||
                reduceOnlyRemainderInvalid;

            if (shouldCancelRemainder) {
                order.status =
                    order.filledQuantity > 0
                        ? "PARTIALLY_CANCELLED"
                        : "CANCELLED";

                this.releaseUnfilledOrderMargin(order);
            } else {
                order.status =
                    order.filledQuantity > 0
                        ? "PARTIALLY_FILLED"
                        : "OPEN";

                this.addOrderToBook(order, ob);
            }
        }

        return order;
    }

    public cancelPerpsOrder(
        market: string,
        orderId: string,
        userId: string,
    ): PerpsOrder {
        const order = this.perpsOrders.get(orderId);

        if (!order) {
            throw new Error("order not found");
        }

        if (order.userId !== userId) {
            throw new Error("unauthorized order cancellation");
        }

        if (order.market !== market) {
            throw new Error("order market mismatch");
        }

        if (
            order.status === "FILLED" ||
            order.status === "CANCELLED" ||
            order.status === "PARTIALLY_CANCELLED"
        ) {
            throw new Error(
                `order cannot be cancelled (status: ${order.status})`,
            );
        }

        const ob = this.perpsOrderBooks.get(order.market);

        if (!ob) {
            throw new Error("market not found");
        }

        const orders =
            order.side === "buy" ? ob.bids : ob.asks;

        const index = orders.findIndex(
            (o) => o.orderId === orderId,
        );

        if (index === -1) {
            throw new Error("order not found in order book");
        }

        this.releaseUnfilledOrderMargin(order);

        orders.splice(index, 1);

        if (order.filledQuantity === 0) {
            order.status = "CANCELLED";
        } else {
            order.status = "PARTIALLY_CANCELLED";
        }

        return order;
    }

    public getPerpsOrder(
        orderId: string,
        userId: string,
    ): PerpsOrder {
        const order = this.perpsOrders.get(orderId);

        if (!order || order.userId !== userId) {
            throw new Error("order not found");
        }

        return order;
    }

    public getDepth(market: string): Depth {
        if (!PerpsExchangeStore.PERPS_MARKETS.includes(market)) {
            throw new Error("invalid perps market");
        }

        const book = this.perpsOrderBooks.get(market);

        if (!book) {
            throw new Error("order book not found");
        }

        const bidLevels = new Map<number, number>();

        for (const order of book.bids) {
            const remainingQty =
                order.quantity - order.filledQuantity;

            bidLevels.set(
                order.price,
                (bidLevels.get(order.price) || 0) +
                    remainingQty,
            );
        }

        const askLevels = new Map<number, number>();

        for (const order of book.asks) {
            const remainingQty =
                order.quantity - order.filledQuantity;

            askLevels.set(
                order.price,
                (askLevels.get(order.price) || 0) +
                    remainingQty,
            );
        }

        const finalBids = Array.from(
            bidLevels.entries(),
        ).map(([price, count]) => ({
            price,
            count,
        }));

        const finalAsks = Array.from(
            askLevels.entries(),
        ).map(([price, count]) => ({
            price,
            count,
        }));

        return {
            bids: finalBids,
            asks: finalAsks,
        };
    }

    public getPosition(
        userId: string,
        market: string,
    ): PerpsPosition {
        if (!PerpsExchangeStore.PERPS_MARKETS.includes(market)) {
            throw new Error("invalid perps market");
        }

        const position = this.perpsPosition
            .get(market)
            ?.get(userId);

        if (!position || position.status !== "OPEN") {
            throw new Error(
                `no position found in market ${market} for user ${userId}`,
            );
        }

        return position;
    }

    public getUserBalance(
        userId: string,
    ): {
        balance: Record<string, number>;
        locked: Record<string, number>;
    } {
        return this.balanceStore.getUserBalance(userId);
    }

    public getUserPosition(
        userId: string,
    ): PerpsPosition[] {
        const positions: PerpsPosition[] = [];

        for (const market of PerpsExchangeStore.PERPS_MARKETS) {
            const position = this.perpsPosition
                .get(market)
                ?.get(userId);

            if (position && position.status === "OPEN") {
                positions.push(position);
            }
        }

        return positions;
    }
}

export const perpsExchangeStore =
    new PerpsExchangeStore(balanceStore);