import "dotenv/config"
import express from "express"
import { prisma } from "./db.js"  // .js using ensures the paths remain valid after compilation (avoid runtime module resolution issues)
import { authRouter } from "./routes/auth-router.js";
import { sendToEngine, initBroker } from "./utils/broker.js";
import { spotOrderRouter,perpsOrderRouter } from "./routes/order-routes.js";
import { spotMarketRouter,perpsMarketRouter } from "./routes/market-router.js";
import { spotUserRouter,perpsUserRouter } from "./routes/user-routes.js";
import { addQueueProps } from "./middleware/spotOrPerps.js";
import { perpsFundingRouter } from "./routes/funding-router.js";

const app = express();
const PORT  = Number(process.env.PORT) || 3000; // or 3000 if the Port is NaN Not a number

app.use(express.json());

app.get("/health", (_req , res) =>{ // to check whether server is alive or not and _req becausae we dont need paramerter i.e recive parameter but i dont wanrt to use it  
    res.json({status:"ok"});
})
app.use(addQueueProps); // global middleware to add queue properties to the request object, this will be used by the route handlers to determine which queue to send messages to in the broker
app.use("/api/vi/auth", authRouter);
app.use("/spot/order", spotOrderRouter);
app.use("/spot/depth", spotMarketRouter);
app.use("/spot", spotUserRouter);
/// perps inside function not implmented
app.use("/perps/order",perpsOrderRouter);
app.use("/perps/depth", perpsMarketRouter);
app.use("/perps/funding", perpsFundingRouter);
app.use("/perps", perpsUserRouter);

app.get("/db-check" , async (_req , res) => {
    const count = await prisma.user.count();
    console.log(count);
    res.json({users:count})
})

app.get("/debug/ping-engine", async (_req, res)=>{
   try {
        // const result = await sendToEngine("get_depth",{market:"BTC_USDT"});
        // LPUSH response-queue-1 "{\"correlationId\":\"c8d72c2c-4599-4ead-86ea-22e0edb74672\",\"payload\":{\"bids\":[],\"asks\":[]}}"
        // to be done withing timer 
        res.json({
            "message":"pong from debug ping-engine endpoint"
        });    
   } catch (err) {
        res.status(500).json({error: (err as Error).message});
   } 
})

initBroker()
    .then(() => {
        app.listen(PORT, () => console.log(`backend ${process.env.BACKEND_INSTANCE_ID} listening @ PORT: ${PORT}`));
    })
    .catch((err) => {
        console.error("broker init failed:", err);
        process.exit(1);
    });