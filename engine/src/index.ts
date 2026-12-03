import "dotenv/config.js"
import { redis } from "./utils/redis";
import type { EngineRequest } from "./types/engine-message";
import { handleEngineRequest } from "./handler.js";
import { BinancePriceWs } from "./service/binance-ws.js";

if(!process.env.INCOMING_QUEUE){
    throw new Error("INCOMING_QUEUE is required!");
}

const INCOMING_QUEUE = process.env.INCOMING_QUEUE

async function main (): Promise <void>{
    while(true){
        try{
            const result = await redis.brpop (INCOMING_QUEUE , 0 )
            if(!result) continue;

            const [, raw]  = result ;
            const request = JSON.parse(raw) as EngineRequest

            let payload : unknown ;
            try {
                payload = handleEngineRequest(request);
            } catch (err) {
                payload = { error: (err as Error).message };
            }

            await redis.lpush(

                request.responseQueue,
                
                JSON.stringify({
                    correlationId: request.correlationId,
                    payload,
                }),
            );
        }catch(err) {
            
            console.error("engine loop error:", err);
            //setTimeout(() => {}, 1000);
            await new Promise((r) => setTimeout(r, 1000));
        
        }
    }
}
const bs = new BinancePriceWs();
bs.connect();

main().catch((err) => {
  console.error("engine crashed: ", err);
  process.exit(1);
});

// error call stack ke upar bubble karta rehta hai jab tak koi try/catch na mile. So:
// nestedFunction throws → getUserBalance (no catch) → handleEngineRequest (no catch) → index.ts catch → { error: message } as payload.
// Koi bhi intermediate function mein try/catch nahi chahiye — bas ek top-level catch kaafi hai.