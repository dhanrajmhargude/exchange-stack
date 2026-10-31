export type Side = "buy"|"sell";
export type OrderType = "limit" | "market";

export interface Order{
    orderId: string ;
    userId : string;
    market : string;
    orderType : OrderType;
    price : number ;
    filledQuantity : string ;
    side: Side;
}

export interface OrderBook {
    bids:Order[];   // bids sorted by price high -> low (best buyer first)
    ask:Order[];      // bids sorted by price low ->  high (best seller first)
}

class ExchangeStore {
    
    private orderBooks = new Map<string , OrderBook >();
    private orders = new Map <string , Order>();
    private balance = new Map <string , Map<string,number>>();

    createOrder(_input : Omit< Order , "orderId" | "filledQuantity">):unknown{
        
        throw new Error("createOrder not implemented");
    }
    cancelOrder( _market: string , _orderId : string ):unknown{
        
        throw new Error("cancelorder not implemented");
    }
    getOrder(_orderId : string):unknown{
        
        throw new Error("getrder not implemented");
    }
    getDepth(_orderId:string):unknown{
        
        throw new Error("getdepth not implemented");   
    }
    getUserBalance(_userId: string): unknown {
        
        throw new Error("getUserBalance not implemented");
    }
    deposit(_userId: string, _asset: string, _amount: number){

        throw new Error("deposit not implemented");
    };
}

export const exchangeStore = new ExchangeStore();