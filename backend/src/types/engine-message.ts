export type EngineRequestType = 
| "create_order"
| "cancel_order"
| "get_order"
| "get_depth"
| "get_user_balance"
| "deposit"
| "get_position"
| "get_user_position"

export interface EngineRequest < T = unknown > {
    type:EngineRequestType ;
    data : T ;
    correlationId: string;
    responseQueue: string;
}

export interface EngineResponse < T = unknown > {
    correlationId: string;
    payload : T ;
}