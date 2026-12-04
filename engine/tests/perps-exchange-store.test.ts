import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { BalanceStore } from "../src/store/balance-store";
import { PerpsExchangeStore } from "../src/store/perp-exchange-store";

type CreateOrderInput = Parameters<
  PerpsExchangeStore["createPerpsOrder"]
>[0];

type TestResult = {
  section: string;
  name: string;
  passed: boolean;
  duration_ms: number;
  response?: unknown;
  error?: string;
};

type Fixture = {
  balances: BalanceStore;
  store: PerpsExchangeStore;
};

const RUN_AT = new Date().toISOString();
const MARKET = "BTC_USD";
const QUOTE = "USD";
const RESULTS: TestResult[] = [];

let PASS = 0;
let FAIL = 0;
let TOTAL = 0;
let CURRENT_SECTION = "";

function section(name: string): void {
  CURRENT_SECTION = name;
  console.log("\n" + "─".repeat(78));
  console.log(name);
  console.log("─".repeat(78));
}

function runTest(name: string, callback: () => unknown): void {
  TOTAL++;
  const started = performance.now();

  try {
    const response = callback();
    const duration = Number((performance.now() - started).toFixed(2));
    PASS++;
    RESULTS.push({
      section: CURRENT_SECTION,
      name,
      passed: true,
      duration_ms: duration,
      response,
    });
    console.log(`  PASS  ${name} (${duration} ms)`);
  } catch (error) {
    const duration = Number((performance.now() - started).toFixed(2));
    const message = error instanceof Error ? error.message : String(error);
    FAIL++;
    RESULTS.push({
      section: CURRENT_SECTION,
      name,
      passed: false,
      duration_ms: duration,
      error: message,
    });
    console.log(`  FAIL  ${name}`);
    console.log(`        ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(
      `${message}: expected ${String(expected)}, received ${String(actual)}`,
    );
  }
}

function assertDeepEqual(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `${message}\nExpected: ${JSON.stringify(expected)}\nReceived: ${JSON.stringify(actual)}`,
    );
  }
}

function assertTrue(value: boolean, message: string): void {
  if (!value) throw new Error(message);
}

function assertApprox(
  actual: number,
  expected: number,
  message: string,
  tolerance = 1e-9,
): void {
  if (!Number.isFinite(actual) || Math.abs(actual - expected) > tolerance) {
    throw new Error(
      `${message}: expected approximately ${expected}, received ${actual}`,
    );
  }
}

function assertThrows(
  callback: () => unknown,
  expectedMessage: string,
): { error: string } {
  try {
    callback();
  } catch (error) {
    const actual = error instanceof Error ? error.message : String(error);
    if (actual !== expectedMessage) {
      throw new Error(
        `Expected error "${expectedMessage}", received "${actual}"`,
      );
    }
    return { error: actual };
  }
  throw new Error(`Expected error "${expectedMessage}", but no error was thrown`);
}

function createFixture(): Fixture {
  const balances = new BalanceStore();
  const store = new PerpsExchangeStore(balances);
  return { balances, store };
}

function fundUser(
  balances: BalanceStore,
  userId: string,
  amount = 100_000,
): void {
  balances.getBalance(userId).set(QUOTE, amount);
}

function createOrderInput(
  overrides: Partial<CreateOrderInput> = {},
): CreateOrderInput {
  return {
    userId: "alice",
    market: MARKET,
    side: "buy",
    price: 100,
    quantity: 1,
    orderType: "limit",
    leverage: 10,
    ...overrides,
  };
}

function openPosition(
  fixture: Fixture,
  userId: string,
  side: "LONG" | "SHORT",
  price = 100,
  quantity = 1,
  leverage = 10,
): { makerOrderId: string; positionOrderId: string } {
  const counterpartyId = `counterparty_${userId}_${side}_${price}_${quantity}`;
  if (!fixture.balances.getBalance(userId).has(QUOTE)) {
    fundUser(fixture.balances, userId);
  }
  if (!fixture.balances.getBalance(counterpartyId).has(QUOTE)) {
    fundUser(fixture.balances, counterpartyId);
  }

  const makerSide = side === "LONG" ? "sell" : "buy";
  const positionSide = side === "LONG" ? "buy" : "sell";

  const maker = fixture.store.createPerpsOrder(
    createOrderInput({
      userId: counterpartyId,
      side: makerSide,
      price,
      quantity,
      leverage,
    }),
  );

  const positionOrder = fixture.store.createPerpsOrder(
    createOrderInput({
      userId,
      side: positionSide,
      price,
      quantity,
      leverage,
    }),
  );

  assertEqual(positionOrder.status, "FILLED", "Position-opening order status");
  return {
    makerOrderId: maker.orderId,
    positionOrderId: positionOrder.orderId,
  };
}

function getBalance(fixture: Fixture, userId: string) {
  return fixture.store.getUserBalance(userId);
}

function finaliseResults(): void {
  const passRate = TOTAL === 0 ? 0 : Number(((PASS / TOTAL) * 100).toFixed(2));
  const report = {
    run_at: RUN_AT,
    suite: "perps-engine-store",
    market: MARKET,
    summary: {
      total: TOTAL,
      pass: PASS,
      fail: FAIL,
      pass_rate: passRate,
      duration_ms: Number(
        RESULTS.reduce((total, item) => total + item.duration_ms, 0).toFixed(2),
      ),
    },
    tests: RESULTS,
  };

  const resultPath = resolve(process.cwd(), "perps-test-results.json");
  writeFileSync(resultPath, JSON.stringify(report, null, 2));

  console.log("\n" + "═".repeat(78));
  console.log("PERPS ENGINE STORE — FINAL SUMMARY");
  console.log("═".repeat(78));
  console.log(`Total      : ${TOTAL}`);
  console.log(`Passed     : ${PASS}`);
  console.log(`Failed     : ${FAIL}`);
  console.log(`Pass rate  : ${passRate}%`);
  console.log(`JSON report: ${resultPath}`);
  console.log("═".repeat(78));

  if (FAIL > 0) process.exitCode = 1;
}

console.log("\nPERPS ENGINE STORE TEST SUITE");
console.log(`Market: ${MARKET}`);
console.log(`Run at: ${RUN_AT}`);

// 1. INITIALIZATION
section("1 · INITIALIZATION");

runTest("BTC_USD order book initializes with empty bids and asks", () => {
  const { store } = createFixture();
  assertDeepEqual(store.getDepth(MARKET), { bids: [], asks: [] }, "Initial depth");
  return store.getDepth(MARKET);
});

runTest("Unsupported market is rejected by getDepth", () => {
  const { store } = createFixture();
  return assertThrows(() => store.getDepth("ETH_USD"), "invalid perps market");
});

// 2. ORDER INPUT VALIDATION
section("2 · ORDER INPUT VALIDATION");

runTest("Reject invalid market", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ market: "DOGE_USD" })),
    "invalid market",
  );
});

runTest("Reject zero leverage", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ leverage: 0 })),
    "leverage must be between 1 and 125",
  );
});

runTest("Reject negative leverage", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ leverage: -1 })),
    "leverage must be between 1 and 125",
  );
});

runTest("Reject leverage greater than 125", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ leverage: 126 })),
    "leverage must be between 1 and 125",
  );
});

runTest("Accept maximum leverage of 125", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 100);
  const order = store.createPerpsOrder(
    createOrderInput({ price: 100, quantity: 1, leverage: 125 }),
  );
  assertEqual(order.status, "OPEN", "Order status");
  assertApprox(getBalance({ balances, store }, "alice").locked.USD!, 0.8, "Locked margin");
  return { order, balance: getBalance({ balances, store }, "alice") };
});

runTest("Reject zero quantity", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ quantity: 0 })),
    "quantity should be greater than 0",
  );
});

runTest("Reject negative quantity", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ quantity: -1 })),
    "quantity should be greater than 0",
  );
});

runTest("Reject NaN quantity", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ quantity: Number.NaN })),
    "quantity should be greater than 0",
  );
});

runTest("Reject infinite quantity", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ quantity: Number.POSITIVE_INFINITY })),
    "quantity should be greater than 0",
  );
});

runTest("Reject zero price", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ price: 0 })),
    "price should be greater than 0",
  );
});

runTest("Reject negative price", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ price: -1 })),
    "price should be greater than 0",
  );
});

runTest("Reject NaN price", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ price: Number.NaN })),
    "price should be greater than 0",
  );
});

runTest("Reject invalid order side", () => {
  const { store } = createFixture();
  const input = { ...createOrderInput(), side: "hold" } as unknown as CreateOrderInput;
  return assertThrows(() => store.createPerpsOrder(input), "invalid order side");
});

runTest("Reject invalid order type", () => {
  const { store } = createFixture();
  const input = { ...createOrderInput(), orderType: "stop" } as unknown as CreateOrderInput;
  return assertThrows(() => store.createPerpsOrder(input), "invalid order type");
});

// 3. MARGIN VALIDATION AND LOCKING
section("3 · MARGIN VALIDATION AND LOCKING");

runTest("Reject order when available USD is insufficient", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 10);
  const error = assertThrows(
    () => store.createPerpsOrder(createOrderInput({ price: 100, quantity: 2, leverage: 10 })),
    "not enough balance to place order",
  );
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 10 },
    locked: {},
  }, "Balance must remain unchanged");
  return { ...error, balance: getBalance({ balances, store }, "alice") };
});

runTest("Limit buy locks price × quantity ÷ leverage", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  const order = store.createPerpsOrder(createOrderInput({ price: 100, quantity: 2, leverage: 10 }));
  assertEqual(order.status, "OPEN", "Order status");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 980 },
    locked: { USD: 20 },
  }, "Balance after margin lock");
  return { order, balance: getBalance({ balances, store }, "alice") };
});

runTest("Limit sell locks margin from the seller", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "bob", 1000);
  const order = store.createPerpsOrder(createOrderInput({
    userId: "bob", side: "sell", price: 100, quantity: 2, leverage: 10,
  }));
  assertEqual(order.status, "OPEN", "Order status");
  assertDeepEqual(getBalance({ balances, store }, "bob"), {
    balance: { USD: 980 },
    locked: { USD: 20 },
  }, "Seller balance after margin lock");
  return { order, balance: getBalance({ balances, store }, "bob") };
});

runTest("No balance is locked when order validation fails", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 50);
  assertThrows(
    () => store.createPerpsOrder(createOrderInput({ price: 100, quantity: 10, leverage: 1 })),
    "not enough balance to place order",
  );
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 50 },
    locked: {},
  }, "No funds should be locked");
  assertDeepEqual(store.getDepth(MARKET), { bids: [], asks: [] }, "Order book should remain empty");
  return getBalance({ balances, store }, "alice");
});

// 4. LIMIT ORDERS AND ORDER BOOK
section("4 · LIMIT ORDERS AND ORDER BOOK");

runTest("Unmatched buy limit order rests on bids", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  const order = store.createPerpsOrder(createOrderInput({ price: 100, quantity: 2 }));
  assertEqual(order.status, "OPEN", "Order status");
  assertDeepEqual(store.getDepth(MARKET), {
    bids: [{ price: 100, count: 2 }], asks: [],
  }, "Depth after resting buy");
  return { order, depth: store.getDepth(MARKET) };
});

runTest("Unmatched sell limit order rests on asks", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "bob");
  const order = store.createPerpsOrder(createOrderInput({ userId: "bob", side: "sell", price: 105, quantity: 3 }));
  assertEqual(order.status, "OPEN", "Order status");
  assertDeepEqual(store.getDepth(MARKET), {
    bids: [], asks: [{ price: 105, count: 3 }],
  }, "Depth after resting sell");
  return { order, depth: store.getDepth(MARKET) };
});

runTest("Aggregate bid quantities at identical prices", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  fundUser(balances, "bob");
  store.createPerpsOrder(createOrderInput({ userId: "alice", price: 100, quantity: 2 }));
  store.createPerpsOrder(createOrderInput({ userId: "bob", price: 100, quantity: 3 }));
  const depth = store.getDepth(MARKET);
  assertDeepEqual(depth.bids, [{ price: 100, count: 5 }], "Aggregated bids");
  return depth;
});

runTest("Aggregate ask quantities at identical prices", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  fundUser(balances, "bob");
  store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 100, quantity: 2 }));
  store.createPerpsOrder(createOrderInput({ userId: "bob", side: "sell", price: 100, quantity: 3 }));
  const depth = store.getDepth(MARKET);
  assertDeepEqual(depth.asks, [{ price: 100, count: 5 }], "Aggregated asks");
  return depth;
});

runTest("Bids are sorted highest price first", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  fundUser(balances, "bob");
  store.createPerpsOrder(createOrderInput({ userId: "alice", price: 90, quantity: 1 }));
  store.createPerpsOrder(createOrderInput({ userId: "bob", price: 100, quantity: 1 }));
  const depth = store.getDepth(MARKET);
  assertDeepEqual(depth.bids, [
    { price: 100, count: 1 },
    { price: 90, count: 1 },
  ], "Bid priority");
  return depth;
});

runTest("Asks are sorted lowest price first", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  fundUser(balances, "bob");
  store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 120, quantity: 1 }));
  store.createPerpsOrder(createOrderInput({ userId: "bob", side: "sell", price: 110, quantity: 1 }));
  const depth = store.getDepth(MARKET);
  assertDeepEqual(depth.asks, [
    { price: 110, count: 1 },
    { price: 120, count: 1 },
  ], "Ask priority");
  return depth;
});
// 5. CORE MATCH LIFECYCLE
section("5 · CORE MATCH LIFECYCLE — LIMIT ORDER, FILL AND POSITION");

runTest("Crossing buy and sell orders execute at maker price", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller", 1000);
  fundUser(balances, "buyer", 1000);

  const sell = store.createPerpsOrder(createOrderInput({
    userId: "seller", side: "sell", price: 100, quantity: 1, leverage: 10,
  }));
  const buy = store.createPerpsOrder(createOrderInput({
    userId: "buyer", side: "buy", price: 110, quantity: 1, leverage: 10,
  }));

  assertEqual(sell.status, "FILLED", "Maker sell status");
  assertEqual(buy.status, "FILLED", "Taker buy status");
  assertEqual(buy.avgPrice, 100, "Taker maker-price average");
  assertEqual(buy.fills[0]?.price, 100, "Fill execution price");
  assertEqual(buy.fills[0]?.makerOrderId, sell.orderId, "Fill maker ID");
  assertEqual(buy.fills[0]?.takerOrderId, buy.orderId, "Fill taker ID");
  assertDeepEqual(getBalance({ balances, store }, "buyer"), {
    balance: { USD: 990 }, locked: { USD: 10 },
  }, "Buyer margin is reconciled to maker execution price");
  return { sell, buy, buyerBalance: getBalance({ balances, store }, "buyer") };
});

runTest("A filled trade creates a LONG for buyer and SHORT for seller", () => {
  const fixture = createFixture();
  fundUser(fixture.balances, "seller", 1000);
  fundUser(fixture.balances, "buyer", 1000);
  fixture.store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 1 }));
  fixture.store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 100, quantity: 1 }));

  const long = fixture.store.getPosition("buyer", MARKET);
  const short = fixture.store.getPosition("seller", MARKET);
  assertEqual(long.side, "LONG", "Buyer position side");
  assertEqual(short.side, "SHORT", "Seller position side");
  assertEqual(long.size, 1, "Buyer position size");
  assertEqual(short.size, 1, "Seller position size");
  assertEqual(long.entryPrice, 100, "Buyer entry price");
  assertEqual(short.entryPrice, 100, "Seller entry price");
  return { long, short };
});

runTest("Both maker and taker record the fill", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller");
  fundUser(balances, "buyer");
  const sell = store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 1 }));
  const buy = store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 100, quantity: 1 }));
  const maker = store.getPerpsOrder(sell.orderId, "seller");
  const taker = store.getPerpsOrder(buy.orderId, "buyer");
  assertEqual(maker.fills.length, 1, "Maker fills length");
  assertEqual(taker.fills.length, 1, "Taker fills length");
  assertEqual(maker.fills[0]?.quantity, 1, "Maker fill quantity");
  assertEqual(taker.fills[0]?.quantity, 1, "Taker fill quantity");
  return { maker, taker };
});

runTest("A non-crossing limit order does not execute", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller");
  fundUser(balances, "buyer");
  store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 120, quantity: 1 }));
  const buy = store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 110, quantity: 1 }));
  assertEqual(buy.status, "OPEN", "Buy status");
  assertEqual(buy.filledQuantity, 0, "Buy filled quantity");
  assertDeepEqual(store.getDepth(MARKET), {
    bids: [{ price: 110, count: 1 }],
    asks: [{ price: 120, count: 1 }],
  }, "Both sides remain in book");
  return { buy, depth: store.getDepth(MARKET) };
});

runTest("Matching selects the best ask price first", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller_high");
  fundUser(balances, "seller_low");
  fundUser(balances, "buyer");
  store.createPerpsOrder(createOrderInput({ userId: "seller_high", side: "sell", price: 110, quantity: 1 }));
  store.createPerpsOrder(createOrderInput({ userId: "seller_low", side: "sell", price: 100, quantity: 1 }));
  const buy = store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 120, quantity: 1 }));
  assertEqual(buy.avgPrice, 100, "Best ask execution price");
  return { buy, firstFill: buy.fills[0] };
});

runTest("A partially filled maker order remains in the book with remaining quantity", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller", 1000);
  fundUser(balances, "buyer", 1000);
  const sell = store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 3 }));
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 110, quantity: 1 }));
  const updatedSell = store.getPerpsOrder(sell.orderId, "seller");
  assertEqual(updatedSell.status, "PARTIALLY_FILLED", "Maker status");
  assertEqual(updatedSell.filledQuantity, 1, "Maker filled quantity");
  assertDeepEqual(store.getDepth(MARKET).asks, [{ price: 100, count: 2 }], "Remaining ask quantity");
  return { order: updatedSell, depth: store.getDepth(MARKET) };
});

runTest("A partially filled maker order can later become FILLED", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller", 1000);
  fundUser(balances, "buyer_one", 1000);
  fundUser(balances, "buyer_two", 1000);
  const sell = store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 3 }));
  store.createPerpsOrder(createOrderInput({ userId: "buyer_one", side: "buy", price: 110, quantity: 1 }));
  store.createPerpsOrder(createOrderInput({ userId: "buyer_two", side: "buy", price: 110, quantity: 2 }));
  const finalSell = store.getPerpsOrder(sell.orderId, "seller");
  assertEqual(finalSell.status, "FILLED", "Final maker status");
  assertEqual(finalSell.filledQuantity, 3, "Final filled quantity");
  assertEqual(finalSell.fills.length, 2, "Maker fill count");
  return finalSell;
});

runTest("Taker average price is weighted across multiple fills", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller_one");
  fundUser(balances, "seller_two");
  fundUser(balances, "buyer");
  store.createPerpsOrder(createOrderInput({ userId: "seller_one", side: "sell", price: 100, quantity: 1 }));
  store.createPerpsOrder(createOrderInput({ userId: "seller_two", side: "sell", price: 110, quantity: 1 }));
  const buy = store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 110, quantity: 2 }));
  assertEqual(buy.status, "FILLED", "Taker status");
  assertEqual(buy.fills.length, 2, "Number of fills");
  assertApprox(buy.avgPrice, 105, "Weighted average execution price");
  return { avgPrice: buy.avgPrice, fills: buy.fills };
});

runTest("Self-trade is prevented and taker remainder is cancelled", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  const maker = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 100, quantity: 1 }));
  const taker = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 110, quantity: 1 }));
  assertEqual(taker.status, "CANCELLED", "Self-trade taker status");
  assertEqual(taker.filledQuantity, 0, "Self-trade filled quantity");
  assertEqual(store.getPerpsOrder(maker.orderId, "alice").status, "OPEN", "Resting maker status");
  assertDeepEqual(store.getDepth(MARKET).asks, [{ price: 100, count: 1 }], "Maker remains in asks");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 990 }, locked: { USD: 10 },
  }, "Only maker margin remains locked");
  return { maker: store.getPerpsOrder(maker.orderId, "alice"), taker, balance: getBalance({ balances, store }, "alice") };
});

// 6. ORDER RETRIEVAL AND ACCESS
section("6 · ORDER RETRIEVAL AND OWNERSHIP");

runTest("Retrieve an order belonging to its owner", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  const order = store.createPerpsOrder(createOrderInput());
  assertEqual(store.getPerpsOrder(order.orderId, "alice").orderId, order.orderId, "Retrieved order ID");
  return store.getPerpsOrder(order.orderId, "alice");
});

runTest("Reject retrieval of a nonexistent order", () => {
  const { store } = createFixture();
  return assertThrows(() => store.getPerpsOrder("missing-order", "alice"), "order not found");
});

runTest("Reject retrieval of another user's order", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  const order = store.createPerpsOrder(createOrderInput());
  return assertThrows(() => store.getPerpsOrder(order.orderId, "bob"), "order not found");
});

// 7. CANCELLATION
section("7 · CANCELLATION AND MARGIN RELEASE");

runTest("Cancel an OPEN order, remove it from depth and unlock all remaining margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  const order = store.createPerpsOrder(createOrderInput({ price: 100, quantity: 2, leverage: 10 }));
  const cancelled = store.cancelPerpsOrder(MARKET, order.orderId, "alice");
  assertEqual(cancelled.status, "CANCELLED", "Cancellation status");
  assertDeepEqual(store.getDepth(MARKET), { bids: [], asks: [] }, "Depth after cancellation");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1000 }, locked: { USD: 0 },
  }, "Balance after cancellation");
  return { cancelled, balance: getBalance({ balances, store }, "alice") };
});

runTest("Reject cancellation of a nonexistent order", () => {
  const { store } = createFixture();
  return assertThrows(() => store.cancelPerpsOrder(MARKET, "missing-order", "alice"), "order not found");
});

runTest("Reject cancellation by a user who does not own the order", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  const order = store.createPerpsOrder(createOrderInput());
  return assertThrows(() => store.cancelPerpsOrder(MARKET, order.orderId, "bob"), "unauthorized order cancellation");
});

runTest("Reject cancellation with a different market", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  const order = store.createPerpsOrder(createOrderInput());
  return assertThrows(() => store.cancelPerpsOrder("ETH_USD", order.orderId, "alice"), "order market mismatch");
});

runTest("Reject double cancellation", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  const order = store.createPerpsOrder(createOrderInput());
  store.cancelPerpsOrder(MARKET, order.orderId, "alice");
  return assertThrows(
    () => store.cancelPerpsOrder(MARKET, order.orderId, "alice"),
    "order cannot be cancelled (status: CANCELLED)",
  );
});

runTest("Reject cancellation of a FILLED order", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller");
  fundUser(balances, "buyer");
  const sell = store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 1 }));
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 100, quantity: 1 }));
  return assertThrows(
    () => store.cancelPerpsOrder(MARKET, sell.orderId, "seller"),
    "order cannot be cancelled (status: FILLED)",
  );
});

runTest("Cancel a partially filled order and unlock only unfilled margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller", 1000);
  fundUser(balances, "buyer", 1000);
  const sell = store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 3, leverage: 10 }));
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 110, quantity: 1, leverage: 10 }));
  const cancelled = store.cancelPerpsOrder(MARKET, sell.orderId, "seller");
  assertEqual(cancelled.status, "PARTIALLY_CANCELLED", "Order status");
  assertEqual(cancelled.filledQuantity, 1, "Filled quantity");
  assertDeepEqual(getBalance({ balances, store }, "seller"), {
    balance: { USD: 990 }, locked: { USD: 10 },
  }, "Seller keeps only open-position margin locked");
  assertDeepEqual(store.getDepth(MARKET), { bids: [], asks: [] }, "Depth after cancellation");
  return { cancelled, balance: getBalance({ balances, store }, "seller") };
});
// 8. MARKET ORDERS
section("8 · MARKET ORDER EDGE CASES");

runTest("Market buy with empty ask book is cancelled and margin is returned", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  const order = store.createPerpsOrder(createOrderInput({
    side: "buy", price: 100, quantity: 1, orderType: "market", leverage: 10,
  }));
  assertEqual(order.status, "CANCELLED", "Market order status");
  assertEqual(order.filledQuantity, 0, "Filled quantity");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1000 }, locked: { USD: 0 },
  }, "Balance after empty-book market buy");
  return { order, balance: getBalance({ balances, store }, "alice") };
});

runTest("Market sell with empty bid book is cancelled and margin is returned", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  const order = store.createPerpsOrder(createOrderInput({
    side: "sell", price: 100, quantity: 1, orderType: "market", leverage: 10,
  }));
  assertEqual(order.status, "CANCELLED", "Market order status");
  assertEqual(order.filledQuantity, 0, "Filled quantity");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1000 }, locked: { USD: 0 },
  }, "Balance after empty-book market sell");
  return { order, balance: getBalance({ balances, store }, "alice") };
});

runTest("Market buy partially fills and cancels its unfilled remainder", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller", 1000);
  fundUser(balances, "buyer", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 1, leverage: 10 }));
  const marketBuy = store.createPerpsOrder(createOrderInput({
    userId: "buyer", side: "buy", price: 110, quantity: 3, orderType: "market", leverage: 10,
  }));
  assertEqual(marketBuy.status, "PARTIALLY_CANCELLED", "Market buy status");
  assertEqual(marketBuy.filledQuantity, 1, "Filled quantity");
  assertEqual(marketBuy.fills.length, 1, "Number of fills");
  assertDeepEqual(getBalance({ balances, store }, "buyer"), {
    balance: { USD: 990 }, locked: { USD: 10 },
  }, "Only executed position margin remains locked");
  return { order: marketBuy, balance: getBalance({ balances, store }, "buyer") };
});

runTest("Market sell partially fills and cancels its unfilled remainder", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "buyer", 1000);
  fundUser(balances, "seller", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 100, quantity: 1, leverage: 10 }));
  const marketSell = store.createPerpsOrder(createOrderInput({
    userId: "seller", side: "sell", price: 90, quantity: 3, orderType: "market", leverage: 10,
  }));
  assertEqual(marketSell.status, "PARTIALLY_CANCELLED", "Market sell status");
  assertEqual(marketSell.filledQuantity, 1, "Filled quantity");
  assertDeepEqual(getBalance({ balances, store }, "seller"), {
    balance: { USD: 990 }, locked: { USD: 10 },
  }, "Only executed position margin remains locked");
  return { order: marketSell, balance: getBalance({ balances, store }, "seller") };
});

// 9. POSITION CREATION AND MANAGEMENT
section("9 · POSITION CREATION AND MANAGEMENT");

runTest("LONG position has expected side, size, margin and liquidation price", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "LONG", 100, 2, 10);
  const position = fixture.store.getPosition("alice", MARKET);
  assertEqual(position.side, "LONG", "Position side");
  assertEqual(position.size, 2, "Position size");
  assertEqual(position.entryPrice, 100, "Entry price");
  assertEqual(position.margin, 20, "Position margin");
  assertEqual(position.liquidationPrice, 90, "Liquidation price");
  assertEqual(position.status, "OPEN", "Position status");
  return position;
});

runTest("SHORT position has expected side, size, margin and liquidation price", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "SHORT", 100, 2, 10);
  const position = fixture.store.getPosition("alice", MARKET);
  assertEqual(position.side, "SHORT", "Position side");
  assertEqual(position.size, 2, "Position size");
  assertEqual(position.entryPrice, 100, "Entry price");
  assertEqual(position.margin, 20, "Position margin");
  assertApprox(position.liquidationPrice, 110, "Liquidation price");
  assertEqual(position.status, "OPEN", "Position status");
  return position;
});

runTest("Adding to a LONG updates size, weighted entry price and margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice");
  fundUser(balances, "seller_one");
  fundUser(balances, "seller_two");
  store.createPerpsOrder(createOrderInput({ userId: "seller_one", side: "sell", price: 100, quantity: 1, leverage: 10 }));
  store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 100, quantity: 1, leverage: 10 }));
  store.createPerpsOrder(createOrderInput({ userId: "seller_two", side: "sell", price: 120, quantity: 1, leverage: 10 }));
  store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 120, quantity: 1, leverage: 10 }));
  const position = store.getPosition("alice", MARKET);
  assertEqual(position.size, 2, "Combined size");
  assertApprox(position.entryPrice, 110, "Weighted average entry price");
  assertEqual(position.margin, 22, "Combined margin");
  return position;
});

runTest("Partially closing a LONG realizes PnL and leaves remaining position open", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 2, 10);
  fundUser(balances, "buyer", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 120, quantity: 1, leverage: 10 }));
  const closeOrder = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 120, quantity: 1, leverage: 10 }));
  const position = store.getPosition("alice", MARKET);
  assertEqual(closeOrder.status, "FILLED", "Close order status");
  assertEqual(position.size, 1, "Remaining position size");
  assertEqual(position.margin, 10, "Remaining position margin");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1010 }, locked: { USD: 10 },
  }, "Balance after partial close and realized profit");
  return { closeOrder, position, balance: getBalance({ balances, store }, "alice") };
});

runTest("Completely closing a LONG removes the open position and releases margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 2, 10);
  fundUser(balances, "buyer", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 120, quantity: 2, leverage: 10 }));
  const closeOrder = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 120, quantity: 2, leverage: 10 }));
  assertEqual(closeOrder.status, "FILLED", "Close order status");
  assertDeepEqual(store.getUserPosition("alice"), [], "No open positions");
  assertThrows(() => store.getPosition("alice", MARKET), `no position found in market ${MARKET} for user alice`);
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1040 }, locked: { USD: 0 },
  }, "Balance after complete close");
  return { closeOrder, balance: getBalance({ balances, store }, "alice") };
});

runTest("An opposite-side order larger than a LONG closes it and flips to SHORT", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 1, 10);
  fundUser(balances, "buyer", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 120, quantity: 2, leverage: 10 }));
  const flipOrder = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 120, quantity: 2, leverage: 10 }));
  const position = store.getPosition("alice", MARKET);
  assertEqual(flipOrder.status, "FILLED", "Flip order status");
  assertEqual(position.side, "SHORT", "Flipped position side");
  assertEqual(position.size, 1, "Flipped position size");
  assertEqual(position.entryPrice, 120, "Flipped position entry price");
  assertEqual(position.margin, 12, "Flipped position margin");
  return { flipOrder, position, balance: getBalance({ balances, store }, "alice") };
});

runTest("getPosition rejects a user with no open position", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.getPosition("alice", MARKET),
    `no position found in market ${MARKET} for user alice`,
  );
});

runTest("getPosition rejects an invalid market", () => {
  const { store } = createFixture();
  return assertThrows(() => store.getPosition("alice", "ETH_USD"), "invalid perps market");
});

runTest("getUserPosition returns all open positions for that user", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "LONG", 100, 1, 10);
  const positions = fixture.store.getUserPosition("alice");
  assertEqual(positions.length, 1, "Open position count");
  assertEqual(positions[0]?.market, MARKET, "Position market");
  assertEqual(fixture.store.getUserPosition("fresh_user").length, 0, "Fresh user position count");
  return positions;
});

runTest("getUserBalance returns available and locked balances", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  store.createPerpsOrder(createOrderInput({ price: 100, quantity: 2, leverage: 10 }));
  assertDeepEqual(store.getUserBalance("alice"), {
    balance: { USD: 980 }, locked: { USD: 20 },
  }, "User balance response");
  return store.getUserBalance("alice");
});
// 10. REDUCE-ONLY ORDERS
section("10 · REDUCE-ONLY ORDER VALIDATION AND EXECUTION");

runTest("Reject reduce-only order when user has no position", () => {
  const { store } = createFixture();
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({ side: "sell", reduceOnly: true })),
    "reduce-only requires an existing position on the opposite side",
  );
});

runTest("Reject reduce-only order that would increase a LONG", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "LONG", 100, 2, 10);
  return assertThrows(
    () => fixture.store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 120, quantity: 1, reduceOnly: true })),
    "reduce-only requires an existing position on the opposite side",
  );
});

runTest("Reject reduce-only quantity greater than the open position", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "LONG", 100, 2, 10);
  return assertThrows(
    () => fixture.store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 120, quantity: 3, reduceOnly: true })),
    "reduce-only quantity exceeds available position size",
  );
});

runTest("Reduce-only order does not lock additional margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 2, 10);
  const before = store.getUserBalance("alice");
  const order = store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "sell", price: 120, quantity: 1, reduceOnly: true,
  }));
  const after = store.getUserBalance("alice");
  assertEqual(order.status, "OPEN", "Reduce-only order status");
  assertEqual(after.balance.USD, before.balance.USD, "Available balance unchanged");
  assertEqual(after.locked.USD, before.locked.USD, "Locked balance unchanged");
  return { order, before, after };
});

runTest("Reject multiple pending reduce-only orders that exceed position size", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "LONG", 100, 2, 10);
  fixture.store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "sell", price: 120, quantity: 1, reduceOnly: true,
  }));
  return assertThrows(
    () => fixture.store.createPerpsOrder(createOrderInput({
      userId: "alice", side: "sell", price: 121, quantity: 2, reduceOnly: true,
    })),
    "reduce-only quantity exceeds available position size",
  );
});

runTest("A reduce-only sell partially reduces a LONG position", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 2, 10);
  fundUser(balances, "buyer", 1000);
  const reduceOrder = store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "sell", price: 120, quantity: 1, reduceOnly: true,
  }));
  const buyerOrder = store.createPerpsOrder(createOrderInput({
    userId: "buyer", side: "buy", price: 120, quantity: 1,
  }));
  const position = store.getPosition("alice", MARKET);
  assertEqual(reduceOrder.status, "FILLED", "Reduce-only order status");
  assertEqual(buyerOrder.status, "FILLED", "Counterparty order status");
  assertEqual(position.side, "LONG", "Remaining side");
  assertEqual(position.size, 1, "Remaining size");
  assertEqual(position.margin, 10, "Remaining margin");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1010 }, locked: { USD: 10 },
  }, "Balance after reduce-only close");
  return { reduceOrder, position, balance: getBalance({ balances, store }, "alice") };
});

runTest("A reduce-only order cannot flip a position", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "LONG", 100, 2, 10);
  return assertThrows(
    () => fixture.store.createPerpsOrder(createOrderInput({
      userId: "alice", side: "sell", price: 120, quantity: 3, reduceOnly: true,
    })),
    "reduce-only quantity exceeds available position size",
  );
});

runTest("Partially filled reduce-only maker order remains valid for remaining position size", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 2, 10);
  fundUser(balances, "buyer", 1000);
  const reduceOrder = store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "sell", price: 120, quantity: 2, reduceOnly: true,
  }));
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 120, quantity: 1 }));
  const partial = store.getPerpsOrder(reduceOrder.orderId, "alice");
  assertEqual(partial.status, "PARTIALLY_FILLED", "Reduce-only order status");
  assertEqual(partial.filledQuantity, 1, "Reduce-only filled quantity");
  assertEqual(store.getPosition("alice", MARKET).size, 1, "Remaining position size");
  return { order: partial, position: store.getPosition("alice", MARKET) };
});

// 11. LIQUIDATION
section("11 · LIQUIDATION");

runTest("LONG is not liquidated before its liquidation price", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "LONG", 100, 1, 10);
  fixture.store.checkAndLiquidate(MARKET, 91);
  const position = fixture.store.getPosition("alice", MARKET);
  assertEqual(position.status, "OPEN", "Position status before threshold");
  assertEqual(position.size, 1, "Position size before threshold");
  return position;
});

runTest("LONG is liquidated when mark price reaches liquidation price", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 1, 10);
  store.checkAndLiquidate(MARKET, 90);
  assertDeepEqual(store.getUserPosition("alice"), [], "Positions after liquidation");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 990 }, locked: { USD: 0 },
  }, "Balance after LONG liquidation");
  return getBalance({ balances, store }, "alice");
});

runTest("SHORT is not liquidated before its liquidation price", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "SHORT", 100, 1, 10);
  fixture.store.checkAndLiquidate(MARKET, 109);
  const position = fixture.store.getPosition("alice", MARKET);
  assertEqual(position.status, "OPEN", "Position status before threshold");
  return position;
});

runTest("SHORT is liquidated when mark price reaches liquidation price", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "SHORT", 100, 1, 10);
  const liquidationPrice = store.getPosition("alice", MARKET).liquidationPrice;
  store.checkAndLiquidate(MARKET, liquidationPrice);
  assertDeepEqual(store.getUserPosition("alice"), [], "Positions after liquidation");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 990 }, locked: { USD: 0 },
  }, "Balance after SHORT liquidation");
  return getBalance({ balances, store }, "alice");
});

runTest("Reject liquidation for unsupported market", () => {
  const { store } = createFixture();
  return assertThrows(() => store.checkAndLiquidate("ETH_USD", 100), "invalid market");
});

runTest("Reject zero mark price", () => {
  const { store } = createFixture();
  return assertThrows(() => store.checkAndLiquidate(MARKET, 0), "invalid mark price");
});

runTest("Reject negative mark price", () => {
  const { store } = createFixture();
  return assertThrows(() => store.checkAndLiquidate(MARKET, -1), "invalid mark price");
});

runTest("Liquidation cancels user's pending orders and releases their reserved margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 1, 10);
  const pending = store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "buy", price: 80, quantity: 1, leverage: 10,
  }));
  assertEqual(store.getUserBalance("alice").locked.USD, 18, "Position plus pending-order margin before liquidation");
  store.checkAndLiquidate(MARKET, 90);
  assertEqual(store.getPerpsOrder(pending.orderId, "alice").status, "CANCELLED", "Pending order status");
  assertDeepEqual(store.getUserPosition("alice"), [], "Positions after liquidation");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 990 }, locked: { USD: 0 },
  }, "Balance after order cancellation and liquidation");
  assertDeepEqual(store.getDepth(MARKET), { bids: [], asks: [] }, "Order book after liquidation");
  return { pendingOrder: store.getPerpsOrder(pending.orderId, "alice"), balance: getBalance({ balances, store }, "alice") };
});

// 12. ACCOUNTING AND FINAL STATE
section("12 · ACCOUNTING AND FINAL STATE");

runTest("Filled position margin is reflected in locked balance", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "seller", 1000);
  fundUser(balances, "buyer", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 100, quantity: 2, leverage: 10 }));
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 100, quantity: 2, leverage: 10 }));
  assertDeepEqual(store.getUserBalance("buyer"), {
    balance: { USD: 980 }, locked: { USD: 20 },
  }, "Buyer accounting after fill");
  assertDeepEqual(store.getUserBalance("seller"), {
    balance: { USD: 980 }, locked: { USD: 20 },
  }, "Seller accounting after fill");
  return { buyer: store.getUserBalance("buyer"), seller: store.getUserBalance("seller") };
});

runTest("A fully closed position leaves no locked margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 1, 10);
  fundUser(balances, "buyer", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 100, quantity: 1 }));
  store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 100, quantity: 1 }));
  assertEqual(store.getUserBalance("alice").locked.USD ?? 0, 0, "Locked margin after close");
  assertEqual(store.getUserPosition("alice").length, 0, "Open positions after close");
  return store.getUserBalance("alice");
});

runTest("A user with no positions receives an empty positions array", () => {
  const { store } = createFixture();
  assertDeepEqual(store.getUserPosition("fresh_user"), [], "Fresh user's positions");
  return store.getUserPosition("fresh_user");
});
// 13. ADDITIONAL POSITION SCENARIOS
section("13 · ADDITIONAL POSITION SCENARIOS — SHORT, PNL AND POSITION FLIPS");

runTest("Adding to a SHORT updates size, weighted entry price and margin", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "SHORT", 100, 1, 10);
  openPosition(fixture, "alice", "SHORT", 80, 1, 10);
  const position = fixture.store.getPosition("alice", MARKET);
  assertEqual(position.side, "SHORT", "Position side");
  assertEqual(position.size, 2, "Combined size");
  assertApprox(position.entryPrice, 90, "Weighted average entry price");
  assertEqual(position.margin, 18, "Combined margin");
  return position;
});

runTest("Partially closing a SHORT realizes profit and leaves remaining position open", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "SHORT", 100, 2, 10);
  fundUser(balances, "seller", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 80, quantity: 1, leverage: 10 }));
  const closeOrder = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 80, quantity: 1, leverage: 10 }));
  const position = store.getPosition("alice", MARKET);
  assertEqual(closeOrder.status, "FILLED", "Close order status");
  assertEqual(position.size, 1, "Remaining position size");
  assertEqual(position.margin, 10, "Remaining position margin");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1010 }, locked: { USD: 10 },
  }, "Balance after partial SHORT close");
  return { closeOrder, position, balance: getBalance({ balances, store }, "alice") };
});

runTest("Completely closing a SHORT releases position margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "SHORT", 100, 2, 10);
  fundUser(balances, "seller", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 80, quantity: 2, leverage: 10 }));
  const closeOrder = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 80, quantity: 2, leverage: 10 }));
  assertEqual(closeOrder.status, "FILLED", "Close order status");
  assertDeepEqual(store.getUserPosition("alice"), [], "No open positions");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1040 }, locked: { USD: 0 },
  }, "Balance after complete SHORT close");
  return { closeOrder, balance: getBalance({ balances, store }, "alice") };
});

runTest("An opposite-side order larger than a SHORT closes it and flips to LONG", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "SHORT", 100, 1, 10);
  fundUser(balances, "seller", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 80, quantity: 2, leverage: 10 }));
  const flipOrder = store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 80, quantity: 2, leverage: 10 }));
  const position = store.getPosition("alice", MARKET);
  assertEqual(flipOrder.status, "FILLED", "Flip order status");
  assertEqual(position.side, "LONG", "Flipped position side");
  assertEqual(position.size, 1, "Flipped position size");
  assertEqual(position.entryPrice, 80, "Flipped position entry price");
  assertEqual(position.margin, 8, "Flipped position margin");
  return { flipOrder, position };
});

runTest("A losing LONG close realizes the loss against released margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 1, 10);
  fundUser(balances, "buyer", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "buyer", side: "buy", price: 95, quantity: 1, leverage: 10 }));
  store.createPerpsOrder(createOrderInput({ userId: "alice", side: "sell", price: 95, quantity: 1, leverage: 10 }));
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 995 }, locked: { USD: 0 },
  }, "Balance after realized LONG loss");
  assertDeepEqual(store.getUserPosition("alice"), [], "Position closed");
  return getBalance({ balances, store }, "alice");
});

runTest("A losing SHORT close realizes the loss against released margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "SHORT", 100, 1, 10);
  fundUser(balances, "seller", 1000);
  store.createPerpsOrder(createOrderInput({ userId: "seller", side: "sell", price: 105, quantity: 1, leverage: 10 }));
  store.createPerpsOrder(createOrderInput({ userId: "alice", side: "buy", price: 105, quantity: 1, leverage: 10 }));
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 995 }, locked: { USD: 0 },
  }, "Balance after realized SHORT loss");
  assertDeepEqual(store.getUserPosition("alice"), [], "Position closed");
  return getBalance({ balances, store }, "alice");
});

// 14. REDUCE-ONLY SHORT AND CANCELLATION
section("14 · REDUCE-ONLY SHORT AND CANCELLATION");

runTest("A reduce-only buy partially reduces a SHORT position", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "SHORT", 100, 2, 10);
  fundUser(balances, "seller", 1000);
  const reduceOrder = store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "buy", price: 80, quantity: 1, reduceOnly: true,
  }));
  const sellerOrder = store.createPerpsOrder(createOrderInput({
    userId: "seller", side: "sell", price: 80, quantity: 1,
  }));
  const position = store.getPosition("alice", MARKET);
  assertEqual(reduceOrder.status, "FILLED", "Reduce-only order status");
  assertEqual(sellerOrder.status, "FILLED", "Counterparty order status");
  assertEqual(position.side, "SHORT", "Remaining side");
  assertEqual(position.size, 1, "Remaining position size");
  assertEqual(position.margin, 10, "Remaining position margin");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1010 }, locked: { USD: 10 },
  }, "Balance after reducing SHORT");
  return { reduceOrder, position };
});

runTest("A reduce-only buy can completely close a SHORT position", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "SHORT", 100, 1, 10);
  fundUser(balances, "seller", 1000);
  const reduceOrder = store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "buy", price: 80, quantity: 1, reduceOnly: true,
  }));
  store.createPerpsOrder(createOrderInput({
    userId: "seller", side: "sell", price: 80, quantity: 1,
  }));
  assertEqual(reduceOrder.status, "FILLED", "Reduce-only order status");
  assertDeepEqual(store.getUserPosition("alice"), [], "No remaining position");
  assertDeepEqual(getBalance({ balances, store }, "alice"), {
    balance: { USD: 1020 }, locked: { USD: 0 },
  }, "Balance after reduce-only full close");
  return { reduceOrder, balance: getBalance({ balances, store }, "alice") };
});

runTest("Cancelling a resting reduce-only order does not alter position margin", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 1000);
  openPosition({ balances, store }, "alice", "LONG", 100, 1, 10);
  const before = store.getUserBalance("alice");
  const reduceOrder = store.createPerpsOrder(createOrderInput({
    userId: "alice", side: "sell", price: 120, quantity: 1, reduceOnly: true,
  }));
  const cancelled = store.cancelPerpsOrder(MARKET, reduceOrder.orderId, "alice");
  assertEqual(cancelled.status, "CANCELLED", "Reduce-only cancellation status");
  assertDeepEqual(store.getUserBalance("alice"), before, "Balance unchanged by reduce-only cancellation");
  assertEqual(store.getPosition("alice", MARKET).size, 1, "Position remains open");
  return { cancelled, balance: store.getUserBalance("alice") };
});

// 15. ADDITIONAL MARKET AND LIQUIDATION VALIDATION
section("15 · MARKET ORDER FUNDS AND LIQUIDATION VALIDATION");

runTest("Reject a market order when its required margin exceeds available balance", () => {
  const { balances, store } = createFixture();
  fundUser(balances, "alice", 10);
  return assertThrows(
    () => store.createPerpsOrder(createOrderInput({
      userId: "alice", side: "buy", price: 100, quantity: 1,
      orderType: "market", leverage: 1,
    })),
    "not enough balance to place order",
  );
});

runTest("Reject NaN mark price", () => {
  const { store } = createFixture();
  return assertThrows(() => store.checkAndLiquidate(MARKET, Number.NaN), "invalid mark price");
});

runTest("Reject infinite mark price", () => {
  const { store } = createFixture();
  return assertThrows(() => store.checkAndLiquidate(MARKET, Number.POSITIVE_INFINITY), "invalid mark price");
});

runTest("SHORT liquidation triggers at its computed liquidation price", () => {
  const fixture = createFixture();
  openPosition(fixture, "alice", "SHORT", 100, 1, 10);
  const liquidationPrice = fixture.store.getPosition("alice", MARKET).liquidationPrice;
  assertApprox(liquidationPrice, 110, "Computed SHORT liquidation price");
  fixture.store.checkAndLiquidate(MARKET, liquidationPrice);
  assertDeepEqual(fixture.store.getUserPosition("alice"), [], "SHORT is removed after liquidation");
  return { liquidationPrice, positions: fixture.store.getUserPosition("alice") };
});

finaliseResults();