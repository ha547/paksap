import assert from 'node:assert/strict';
import test from 'node:test';
import {createStatusParentalLock,validStatusParentalLock,parentalStatusAllowed,verifyStatusParentalPin,recordFailedParentalPin} from '../src/services/statusParentalLock.ts';

const a='pk_'+'a'.repeat(32),b='pk_'+'b'.repeat(32);
test('parental lock rejects public mode, short PINs, and new contacts',async()=>{
  await assert.rejects(createStatusParentalLock('123456','everyone',[]));
  await assert.rejects(createStatusParentalLock('1234','contacts',[a]));
  const lock=await createStatusParentalLock('123456','contacts',[a]);
  assert.ok(validStatusParentalLock(lock));
  assert.ok(parentalStatusAllowed(lock,a,true));
  assert.equal(parentalStatusAllowed(lock,a,false),false);
  assert.equal(parentalStatusAllowed(lock,b,true),false);
  assert.equal(await verifyStatusParentalPin(lock,'123456'),true);
  assert.equal(await verifyStatusParentalPin(lock,'123457'),false);
  assert.equal(Object.hasOwn(lock,'pin'),false);
  const failed=recordFailedParentalPin(lock,1000);
  assert.equal(failed.failures,1);
  assert.ok(failed.retryAt>1000);
  assert.ok(validStatusParentalLock(JSON.parse(JSON.stringify(failed))));
});
test('no one remains blocked after serialization',async()=>{
  const lock=await createStatusParentalLock('654321','nobody',[a]);
  assert.equal(parentalStatusAllowed(JSON.parse(JSON.stringify(lock)),a,true),false);
  assert.equal(parentalStatusAllowed(undefined,a,true),true);
});
