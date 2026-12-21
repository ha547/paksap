/** Least-privilege OAuth grants for the device-only Paksap connector.
 * In production the parent account database is in memory, never the counter DB.
 * Only opaque token hashes are persisted. Grants are bound to the original
 * first-party account session: expiry, logout and session revocation revoke them.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export const CHATGPT_CLIENT = 'paksap-chatgpt';
export const CHATGPT_CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';
export const CHATGPT_SCOPE = 'paksap.read';
const REQUEST_TTL = 10 * 60_000;
const CODE_TTL = 2 * 60_000;
const ACCESS_TTL = 5 * 60_000;
const GRANT_TTL = 24 * 60 * 60_000;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const PKCE = /^[A-Za-z0-9._~-]{43,128}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const text = (value: unknown): string => typeof value === 'string' ? value : '';
export const challengeFor = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

export interface AuthRequest { client_id: string; redirect_uri: string; resource: string; scope: string; state: string; code_challenge: string; code_challenge_method: string; response_type: string }
export function validateAuthorization(raw: Record<string, unknown>, resource: string): AuthRequest | null {
  const input = {client_id:text(raw.client_id),redirect_uri:text(raw.redirect_uri),resource:text(raw.resource),scope:text(raw.scope),state:text(raw.state),code_challenge:text(raw.code_challenge),code_challenge_method:text(raw.code_challenge_method),response_type:text(raw.response_type)};
  if (input.client_id !== CHATGPT_CLIENT || input.redirect_uri !== CHATGPT_CALLBACK ||
    input.resource !== resource || input.scope !== CHATGPT_SCOPE || !input.state || input.state.length > 512 ||
    input.response_type !== 'code' || input.code_challenge_method !== 'S256' || !SECRET.test(input.code_challenge)) return null;
  return input;
}
type SessionRow = { owner:string; expires_at:number };
type CodeRow = { session_hash:string; challenge:string; resource:string; expires_at:number };
type GrantRow = { id:string; session_hash:string; resource:string; expires_at:number; access_expires_at:number };
export type OAuthTokens = { access_token:string; token_type:'Bearer'; expires_in:number; refresh_token:string; scope:string };

export class ChatgptGrantStore {
  private lastCleanup=0;
  constructor(private readonly db:DatabaseSync, private readonly now:()=>number=Date.now) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS chatgpt_device_requests(
        digest TEXT PRIMARY KEY, body TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chatgpt_device_requests_exp ON chatgpt_device_requests(expires_at);
      CREATE TABLE IF NOT EXISTS chatgpt_auth_codes(
        digest TEXT PRIMARY KEY, session_hash TEXT NOT NULL REFERENCES account_sessions(token_hash) ON DELETE CASCADE,
        challenge TEXT NOT NULL, resource TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chatgpt_codes_exp ON chatgpt_auth_codes(expires_at);
      CREATE TABLE IF NOT EXISTS chatgpt_grants(
        id TEXT PRIMARY KEY, session_hash TEXT NOT NULL REFERENCES account_sessions(token_hash) ON DELETE CASCADE,
        resource TEXT NOT NULL, access_hash TEXT UNIQUE NOT NULL, refresh_hash TEXT UNIQUE NOT NULL,
        access_expires_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chatgpt_grants_exp ON chatgpt_grants(expires_at);
      CREATE INDEX IF NOT EXISTS chatgpt_grants_session ON chatgpt_grants(session_hash);
    `);
  }
  private tx<T>(work:()=>T):T {
    this.db.exec('BEGIN IMMEDIATE');
    try {const value=work();this.db.exec('COMMIT');return value;}
    catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  private cleanup(){
    const now=this.now();
    if(now-this.lastCleanup<60_000)return;
    for(const table of ['chatgpt_device_requests','chatgpt_auth_codes','chatgpt_grants'])
      this.db.prepare('DELETE FROM '+table+' WHERE expires_at<=?').run(now);
    this.lastCleanup=now;
  }
  private session(digest:string):SessionRow|undefined {
    return this.db.prepare('SELECT owner,expires_at FROM account_sessions WHERE token_hash=? AND expires_at>?').get(digest,this.now()) as SessionRow|undefined;
  }
  startDevice(request:AuthRequest):string|null {
    return this.tx(()=>{
      this.cleanup();
      const count=this.db.prepare('SELECT count(*) AS n FROM chatgpt_device_requests WHERE expires_at>?').get(this.now());
      if(Number(count?.n)>=10000)return null;
      const nonce=secret();
      this.db.prepare('INSERT INTO chatgpt_device_requests VALUES(?,?,?)').run(hash(nonce),JSON.stringify(request),this.now()+REQUEST_TTL);
      return nonce;
    });
  }
  deviceRequestPending(nonce:string):boolean {
    return SECRET.test(nonce)&&Boolean(this.db.prepare('SELECT 1 FROM chatgpt_device_requests WHERE digest=? AND expires_at>?').get(hash(nonce),this.now()));
  }
  decideDevice(sessionToken:string,nonce:string,allow:boolean):{request:AuthRequest;code?:string}|null {
    if(!SECRET.test(nonce))return null;
    const sessionHash=hash(sessionToken);
    return this.tx(()=>{
      this.cleanup();
      const row=this.db.prepare('SELECT body FROM chatgpt_device_requests WHERE digest=? AND expires_at>?').get(hash(nonce),this.now());
      if(!row||!this.session(sessionHash))return null;
      this.db.prepare('DELETE FROM chatgpt_device_requests WHERE digest=?').run(hash(nonce));
      const request=JSON.parse(String(row.body)) as AuthRequest;
      if(!allow)return {request};
      const code=secret();
      this.db.prepare('INSERT INTO chatgpt_auth_codes VALUES(?,?,?,?,?)').run(hash(code),sessionHash,request.code_challenge,request.resource,this.now()+CODE_TTL);
      return {request,code};
    });
  }
  private mint(sessionHash:string, resource:string, deadline:number, sessionExpiry:number, grantId?:string):OAuthTokens {
    const access=secret(),refresh=secret(),now=this.now(),accessExpiry=Math.min(deadline,sessionExpiry,now+ACCESS_TTL);
    if(grantId) {
      this.db.prepare('UPDATE chatgpt_grants SET access_hash=?,refresh_hash=?,access_expires_at=?,expires_at=? WHERE id=?')
        .run(hash(access),hash(refresh),accessExpiry,deadline,grantId);
    } else {
      // One connection per browser session. Reauthorization replaces only its
      // earlier grant, never a different account's or device's connection.
      this.db.prepare('DELETE FROM chatgpt_grants WHERE session_hash=? AND resource=?').run(sessionHash,resource);
      this.db.prepare('INSERT INTO chatgpt_grants VALUES(?,?,?,?,?,?,?)').run(secret(),sessionHash,resource,hash(access),hash(refresh),accessExpiry,deadline);
    }
    return {access_token:access,token_type:'Bearer',expires_in:Math.max(0,Math.floor((accessExpiry-now)/1000)),refresh_token:refresh,scope:CHATGPT_SCOPE};
  }
  exchange(raw:Record<string,unknown>, resource:string):OAuthTokens|null {
    if(raw.client_id!==CHATGPT_CLIENT || raw.resource!==resource || (raw.scope!==undefined && raw.scope!==CHATGPT_SCOPE))return null;
    return this.tx(()=>{
      this.cleanup();
      if(raw.grant_type==='authorization_code') {
        const code=text(raw.code),verifier=text(raw.code_verifier);
        if(raw.redirect_uri!==CHATGPT_CALLBACK || !SECRET.test(code) || !PKCE.test(verifier))return null;
        const row=this.db.prepare('SELECT * FROM chatgpt_auth_codes WHERE digest=? AND expires_at>?').get(hash(code),this.now()) as CodeRow|undefined;
        if(!row || row.resource!==resource || !SECRET.test(row.challenge))return null;
        if(!timingSafeEqual(Buffer.from(challengeFor(verifier)),Buffer.from(row.challenge)))return null;
        const session=this.session(row.session_hash);if(!session)return null;
        this.db.prepare('DELETE FROM chatgpt_auth_codes WHERE digest=?').run(hash(code));
        return this.mint(row.session_hash,resource,this.now()+GRANT_TTL,session.expires_at);
      }
      if(raw.grant_type==='refresh_token'){
        const token=text(raw.refresh_token);if(!SECRET.test(token))return null;
        const row=this.db.prepare('SELECT * FROM chatgpt_grants WHERE refresh_hash=? AND expires_at>?').get(hash(token),this.now()) as GrantRow|undefined;
        const session=row&&this.session(row.session_hash);
        if(!row||row.resource!==resource||!session)return null;
        return this.mint(row.session_hash,resource,row.expires_at,session.expires_at,row.id);
      }
      return null;
    });
  }
  authorize(token:string,resource:string):{uid:string}|null {
    if(!SECRET.test(token))return null;
    const row=this.db.prepare('SELECT * FROM chatgpt_grants WHERE access_hash=? AND access_expires_at>? AND expires_at>?').get(hash(token),this.now(),this.now()) as GrantRow|undefined;
    const session=row&&this.session(row.session_hash);
    return row?.resource===resource&&session?{uid:session.owner}:null;
  }
  revokeToken(token:string,resource:string):void {
    if(!SECRET.test(token))return;
    const digest=hash(token);
    this.db.prepare('DELETE FROM chatgpt_grants WHERE resource=? AND (access_hash=? OR refresh_hash=?)').run(resource,digest,digest);
  }
  revokeAccount(uid:string):number {
    return this.tx(()=>{
      this.db.prepare('DELETE FROM chatgpt_auth_codes WHERE session_hash IN (SELECT token_hash FROM account_sessions WHERE owner=?)').run(uid);
      return Number(this.db.prepare('DELETE FROM chatgpt_grants WHERE session_hash IN (SELECT token_hash FROM account_sessions WHERE owner=?)').run(uid).changes);
    });
  }
}
