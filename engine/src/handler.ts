import { SpotExchangeStore } from "./store/spot-exchange-store";
import type {EngineRequest , createOrderRequest  , cancelOrderRequest , getOrderRequest , getDepthRequest , getUserBalanceRequest , depositRequest } from "./types/engine-message"


export function handleEngineRequest(request:EngineRequest): unknown {
     
    switch(request.type){

        case "create_order": {
            const data = request.data as createOrderRequest;
            return SpotExchangeStore.createOrder(data);
        }

        case "cancel_order": {
            const data = request.data as cancelOrderRequest; // type assertion for cancel order request
            return SpotExchangeStore.cancelOrder(data.market, data.orderId);
        }

        case "get_order": {
            const data = request.data as getOrderRequest; // type assertion for get order request
            return SpotExchangeStore.getOrder(data.orderId);
        }
        
        case "get_depth": {
            const data = request.data as getDepthRequest; // type assertion for get depth request
            return SpotExchangeStore.getDepth(data.market);
        }
        
        case "get_user_balance": {
            const data = request.data as getUserBalanceRequest; // type assertion for get user balance request
            return SpotExchangeStore.getUserBalance(data.userId);
        }
        
        case "deposit": {
            const data = request.data as depositRequest; // type assertion for deposit request
            return SpotExchangeStore.deposit(data.userId, data.asset, data.amount);
        }
        
        default: {
            const exhaustive: never = request.type;
            throw new Error(`unknown request type: ${exhaustive}`);
        }
    }    
}