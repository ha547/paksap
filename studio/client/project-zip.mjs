// Minimal ZIP (store) writer. UTF-8 names, CRC32, no compression dependency.
const enc=new TextEncoder();
const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=table[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function record(size){const data=new Uint8Array(size),view=new DataView(data.buffer);return {data,u16:(at,n)=>view.setUint16(at,n,true),u32:(at,n)=>view.setUint32(at,n>>>0,true)};}
export function projectZip(files){
  if(!Array.isArray(files)||!files.length||files.length>300)throw Error('Invalid project files');
  const local=[],central=[],seen=new Set();let offset=0,centralLength=0,total=0;
  for(const file of files){
    if(typeof file.name!=='string'||!file.name.match(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,100}$/)||seen.has(file.name)||typeof file.content!=='string')throw Error('Invalid project filename');
    seen.add(file.name);const name=enc.encode(file.name),bytes=enc.encode(file.content);total+=bytes.length;if(total>20*1024*1024)throw Error('Project is too large');
    const crc=crc32(bytes),h=record(30),c=record(46);
    h.u32(0,0x04034b50);h.u16(4,20);h.u16(6,0x800);h.u16(12,0x21);h.u32(14,crc);h.u32(18,bytes.length);h.u32(22,bytes.length);h.u16(26,name.length);
    c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(8,0x800);c.u16(14,0x21);c.u32(16,crc);c.u32(20,bytes.length);c.u32(24,bytes.length);c.u16(28,name.length);c.u32(42,offset);
    local.push(h.data,name,bytes);central.push(c.data,name);offset+=h.data.length+name.length+bytes.length;centralLength+=c.data.length+name.length;
  }
  const end=record(22);end.u32(0,0x06054b50);end.u16(8,files.length);end.u16(10,files.length);end.u32(12,centralLength);end.u32(16,offset);
  const result=new Uint8Array(offset+centralLength+22);let position=0;
  for(const part of [...local,...central,end.data]){result.set(part,position);position+=part.length;}return result;
}
