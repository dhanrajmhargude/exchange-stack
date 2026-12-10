export interface getUserBalanceReturnType{
    balance :Record <string , number>
    locked : Record <string , number>
}

export interface unlockRequestType{
    userId : string ;
    asset : string ;
    amount : number  ;
}

export class BalanceStore {
    // userId->asset->amount
    private balance = new Map < string , Map<string , number>>();
    private locked = new Map <string , Map <string  , number>>();

    public getLocked ( userId : string){
        let n = this.locked.get(userId);
        if(!n){
            n = new Map < string , number>();
            this.locked.set(userId , n );
        }
        return  n ;
    }

    public getBalance (userId :string){
        let n  = this.balance.get(userId)
        if(!n){
            n = new Map <string , number>();
            this.balance.set(userId , n );
        }
        return n ;
    }

    private validateAmount(amount: number): void {
        if (!Number.isFinite(amount) || amount <= 0) {
            throw new Error("amount must be a positive finite number");
        }
    }

    public lock ( userId : string, assets : string, amount : number): void{ //lock the amount for the trade
        this.validateAmount(amount);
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
            this.locked.set(userId , currentLocked);
        }
        currentLocked.set( assets, (currentLocked.get(assets) || 0 ) + amount, )  //lock kar dena function 
        currentBalance.set(assets ,currentBalanceAmount - amount ) //wallet se amount ghata dena
    }

    public unlock (userId : string , asset :string , amount : number){
        this.validateAmount(amount);
        const currentLocked = this.locked.get(userId);
        const currentBalance = this.balance.get(userId);

        if (!currentLocked) {
            throw new Error("locked balance not found");
        }

        if (!currentBalance) {
            throw new Error("user balance not found");
        }

        const currentLockedAmount = currentLocked?.get(asset) || 0

        if(currentLockedAmount < amount){
            throw new Error ("locked balance is less that lock than amount to unlock")
        }

        currentLocked.set(asset, currentLockedAmount - amount);
        currentBalance.set(asset , (currentBalance.get(asset)||0) + amount )
    }

    public deductLocked(userId: string, asset: string, amount: number): void {
        const currentLocked  = this.locked.get(userId);

        if (!currentLocked) {
            throw new Error("locked balance not found");
        }
        const currentLockedAmount = currentLocked.get(asset) || 0 ;
        if( currentLockedAmount < amount){
            throw new Error("not enough to deduct")
        }
        currentLocked.set( asset,currentLockedAmount - amount ); //deduct amount from the lock for the transfer 
    }

    public credit(userId: string, asset: string, amount: number): void {
        let currentBalance  = this.balance.get(userId);
        if (!currentBalance) {
            currentBalance = new Map<string, number>();
            this.balance.set(userId, currentBalance);
        }
        const currentBalanceAmount = currentBalance.get(asset) || 0;
        currentBalance.set( asset,currentBalanceAmount + amount );     //credit the amount the f
    }

    getUserBalance(userId : string):getUserBalanceReturnType{
        let b1 = this.balance.get(userId);
        let l1 = this.locked.get(userId);

        if (!b1) {
            b1 = new Map<string, number>();
            this.balance.set(userId,b1);
        }
        if (!l1) {
            l1 = new Map<string, number>();
            this.locked.set(userId,l1);
        }

        const ans = {
            balance: Object.fromEntries(b1),
            locked: Object.fromEntries(l1),
        };// return m;  as map is not serializable(bcoz => ) we need to convert it to object
        return ans;
    }

    getUserBalanceOnly(userId: string): Record<string, number> {
        let m = this.balance.get(userId);
        if (!m) {
            m = new Map<string, number>();
            this.balance.set(userId, m);
        }
        // return m;  as map is not serializable(bcoz => ) we need to convert it to object
        return Object.fromEntries(m);
    }

    getUserLockedOnly(userId: string): Record<string, number> {
        let m = this.locked.get(userId);

        if (!m) {
            m = new Map<string, number>();
            this.locked.set(userId, m);
        }
        // return m;  as map is not serializable(bcoz => ) we need to convert it to object
        return Object.fromEntries(m);
    }
      // Serialize all balances to a plain JSON-safe object for snapshotting.
    serialize(): Record<string, { balance: Record<string, number>; locked: Record<string, number> }> {
        const out: Record<string, { balance: Record<string, number>; locked: Record<string, number> }> = {};
        for (const [userId, balMap] of this.balance) {
            out[userId] = {
                balance: Object.fromEntries(balMap),
                locked: Object.fromEntries(this.locked.get(userId) ?? new Map()),
            };
        }
        return out;
    }

  // Rebuild all balance Maps from a snapshot object.
    restoreFromSnapshot(data: Record<string, { balance: Record<string, number>; locked: Record<string, number> }>): void {
        this.balance.clear();
        this.locked.clear();
        for (const [userId, { balance, locked }] of Object.entries(data)) {
            this.balance.set(userId, new Map(Object.entries(balance).map(([a, v]) => [a, Number(v)])));
            this.locked.set(userId, new Map(Object.entries(locked).map(([a, v]) => [a, Number(v)])));
        }
    }

  // Directly set a specific asset balance for a user — used during WAL replay.
    walSetBalance(userId: string, asset: string, available: number, locked: number): void {
        let bal = this.balance.get(userId);
        if (!bal) { bal = new Map(); this.balance.set(userId, bal); }
        bal.set(asset, available);
        let lck = this.locked.get(userId);
        if (!lck) { lck = new Map(); this.locked.set(userId, lck); }
        lck.set(asset, locked);
    }
}

export const balanceStore = new BalanceStore();