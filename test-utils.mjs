import assert from 'node:assert/strict'

// Sign in through the public API, even in tests that seed historical bookings.
export async function register(client,username,phone){
 const password=crypto.randomUUID()
 assert.deepEqual(await client({action:'register',username,password,phone}),{})
 return {action:'userLogin',username,password}
}

// Synthetic record fixtures need the private identifier that the API never returns.
export function ownerFor(env,username){
 const {owner}=env.accounts.byName(username)
 assert.match(owner,/^[a-f0-9]{64}$/)
 return owner
}
