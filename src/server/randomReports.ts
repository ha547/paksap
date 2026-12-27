import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { chmodSync } from 'node:fs';

const key = (id:string) => createHash('sha256').update(id).digest('hex');
export const REPORT_THRESHOLD = 5;

/** Only pseudonymous hashed IDs and distinct report relationships, never media or IPs.
 * Each target has at most five records. SQLite uses disk with a bounded page cache. */
export class RandomReportStore {
 private readonly db:DatabaseSync;
 constructor(filename=':memory:'){
  this.db=new DatabaseSync(filename);
  if(filename!==':memory:')chmodSync(filename,0o600);
  this.db.exec(`PRAGMA cache_size=-256;
   PRAGMA busy_timeout=3000;
   PRAGMA synchronous=FULL;
   CREATE TABLE IF NOT EXISTS reports (
    target TEXT NOT NULL, reporter TEXT NOT NULL,
    PRIMARY KEY(target,reporter)
   ) WITHOUT ROWID;`);
 }
 count(id:string){return Number(this.db.prepare('SELECT COUNT(*) AS n FROM reports WHERE target=?').get(key(id))?.n||0);}
 blocked(id:string){return this.count(id)>=REPORT_THRESHOLD;}
 avoid(a:string,b:string){
  const x=key(a),y=key(b);
  return !!this.db.prepare('SELECT 1 FROM reports WHERE (target=? AND reporter=?) OR (target=? AND reporter=?) LIMIT 1').get(x,y,y,x);
 }
 report(reporter:string,target:string){
  if(reporter===target)return this.count(target);
  this.db.exec('BEGIN IMMEDIATE');
  try{
   if(!this.blocked(target))this.db.prepare('INSERT OR IGNORE INTO reports(target,reporter) VALUES(?,?)').run(key(target),key(reporter));
   const count=this.count(target);this.db.exec('COMMIT');return count;
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 close(){this.db.close();}
}
export function createRandomReportStore(counterPath=process.env.PAKSAP_COUNTER_DB){
 // Production already has a persistent mounted volume for the ID counter.
 // Keep safety records separate from messaging and the existing counter DB.
 if(counterPath)return new RandomReportStore(join(dirname(counterPath),'random-safety.sqlite'));
 if(process.env.NODE_ENV==='production')throw Error('Persistent random safety storage is required.');
 return new RandomReportStore();
}
