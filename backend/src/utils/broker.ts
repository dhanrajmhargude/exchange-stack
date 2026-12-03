import "dotenv/config"
import { v4 as uuidv4 } from "uuid";
import { redis } from "./redis.js";
import type {   EngineRequestType, EngineResponse } from "../types/engine-message";

const INCOMING_QUEUE = process.env.INCOMING_QUEUE!;
const BACKEND_QUEUE_ID = process.env.BACKEND_QUEUE_ID!;
const RESPONSE_QUEUE = process.env.RESPONSE_QUEUE!;
const TIMEOUT_MS = Number(process.env.ENGINE_TIMEOUT_MS!) || 30000;

type Pending = {

    resolve : (value : unknown) => void ;
    reject :(err : Error)=> void ;
    timer : ReturnType<typeof setTimeout> ;
} 

const pending = new Map<string , Pending>();
const SPOT_IQ= "SPOT_"+INCOMING_QUEUE;
const PERPS_IQ= "PERPS_"+INCOMING_QUEUE;
const SPOT_RQ= "SPOT_"+RESPONSE_QUEUE;
const PERPS_RQ= "PERPS_"+RESPONSE_QUEUE;

export async function sendToEngine<TResponse = unknown>(
    type: EngineRequestType,
    data: unknown,
    queue?: "SPOT" | "PERPS",
): Promise<TResponse> {

    const correlationId = uuidv4();

    return new Promise <TResponse> ((resolve , reject ) =>{
        
        const timer = setTimeout(() => {
            pending.delete(correlationId);
            reject(new Error ("engine timeout"))
        }, TIMEOUT_MS);

        pending.set( correlationId , {
            resolve:resolve as ( d : unknown) => void ,
            reject,
            timer,
        })
        if(!queue){
            throw new Error("queue must be specified in data object");
        }
        const queueToPush = queue === "SPOT" ? SPOT_IQ : PERPS_IQ;

        redis.lpush(
            queueToPush ,
            JSON.stringify({
                type , 
                data ,
                correlationId ,
                responseQueue : queue === "SPOT" ? SPOT_RQ : PERPS_RQ,
            }),
        )
        .catch((err)=>{
            clearTimeout(timer);
            pending.delete(correlationId);
            reject(err);
        })

    })
}

export async function sendResponseLoop ():Promise<void>{
    console.log(`backend listening for responses on ${SPOT_RQ} and ${PERPS_RQ}...`);
    while(true){

        try {
            const result = await redis.brpop(SPOT_RQ, PERPS_RQ, 1 );
            if(!result) continue;
            
            const [ ,raw] = result;
            const message = JSON.parse(raw) as EngineResponse;
            const handler = pending.get(message.correlationId);

            if(!handler){
                console.warn(
                    `respose with unknown correlationalid : ${message.correlationId}`
                );
                continue ; 
            }
            clearTimeout(handler.timer);
            pending.delete(message.correlationId);
            handler.resolve(message.payload);

        } catch (err) {
            console.log("response loop error:", err);
            await new Promise((r) => setTimeout(r, 1000));
        }
    }
}