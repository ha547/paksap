// Compile an open-ended, typed expression tree, not a set of project categories.
// Example: Define function invoice(price, quantity, discount) = price * quantity * (1 - discount)
export const expressionLanguages=['Python','JavaScript','TypeScript','C','C++','Perl','jq'];
const blocked=new Set('and or not if then else true false null none def class function return import from for while do end let const var new this self super static public private protected package namespace using include auto bool double float int long short char void string number boolean object struct enum template operator throw try catch switch case default break continue await async yield consteval constexpr type input inputs map select sum min max abs eval exec print log math std isfinite nan inf error checked_div checked v result args value main alignas alignof asm bitand bitor compl concept constinit const_cast co_await co_return co_yield decltype delete dynamic_cast explicit extern friend goto inline mutable noexcept nullptr register reinterpret_cast requires signed sizeof static_assert static_cast thread_local typedef typeid typename union unsigned virtual volatile wchar_t xor and_eq or_eq not_eq xor_eq char8_t char16_t char32_t debugger typeof instanceof arguments interface implements extends enum abstract synchronized transient native assert global nonlocal del lambda pass raise except finally match in is undefined number rangeerror typeerror valueerror overflowerror zerodivisionerror isinstance str tuple list set dict any all len sorted process console document array nan infinity scalar looks_like_number die ref open close defined local our require foreach elsif until unless use strict warnings begin endtype error length false true restrict _bool out_value sin cos tan asin acos atan atan2 exp log10 log2 sqrt cbrt pow ceil floor trunc round fabs fmod remainder hypot copysign fmin fmax ldexp frexp modf scalbn nextafter finite signbit fpclassify isnan isinf'.split(' '));
const identifier=s=>/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(s)&&!blocked.has(s.toLowerCase())&&!/^opv_/.test(s);
const precedence={'||':1,'&&':2,'==':3,'!=':3,'<':4,'<=':4,'>':4,'>=':4,'+':5,'-':5,'*':6,'/':6};
function parse(text,args){
  const tokens=[];let i=0;
  const re=/\s*(\d+(?:\.\d+)?|[A-Za-z][A-Za-z0-9_]*|&&|\|\||==|!=|<=|>=|[+*/!<>=?:()\-])/y;
  while(i<text.length){if(!text.slice(i).trim())break;re.lastIndex=i;const m=re.exec(text);if(!m)throw Error('Unsupported expression syntax near '+text.slice(i,i+15));tokens.push(m[1]);i=re.lastIndex;}
  if(tokens.length>280)throw Error('Use at most 280 expression tokens.');
  let pos=0,depth=0;const peek=()=>tokens[pos],take=()=>tokens[pos++];
  const op=s=>({and:'&&',or:'||',not:'!'})[s]||s;
  function expect(v){if(take()!==v)throw Error('Expected '+v);}
  function atom(){
    if(++depth>50)throw Error('Expression nesting is too deep.');
    const t=take();let n;
    if(t==='('){n=conditional();expect(')');}
    else if(t==='-'||op(t)==='!'){
      const a=atom(),kind=t==='-'?'number':'boolean';
      if(a.type!==kind)throw Error('Invalid unary operator type.');
      n={kind:'unary',operator:op(t),a,type:kind};
    }else if(/^(?:\d+(?:\.\d+)?)$/.test(t||'')){
      const value=Number(t);if(!Number.isFinite(value)||Math.abs(value)>1e12)throw Error('Constants must be finite and within ±1 trillion.');
      n={kind:'literal',value,type:'number'};
    }else if(t==='true'||t==='false')n={kind:'literal',value:t==='true',type:'boolean'};
    else if(args.has(t))n={kind:'parameter',name:t,type:args.get(t)};
    else throw Error('Unknown parameter or unsupported token: '+(t??'end of expression'));
    depth--;return n;
  }
  function binary(min){
    let a=atom();
    while(precedence[op(peek())]>=min){
      const operator=op(take()),b=binary(precedence[operator]+1);
      const logic=['&&','||'].includes(operator),equal=['==','!='].includes(operator),arithmetic=['+','-','*','/'].includes(operator);
      if(logic?(a.type!=='boolean'||b.type!=='boolean'):equal?a.type!==b.type:(a.type!=='number'||b.type!=='number'))throw Error('Incompatible operands for '+operator);
      if(operator==='/'&&b.kind==='literal'&&b.value===0)throw Error('Division by zero is invalid.');
      a={kind:'binary',operator,a,b,type:arithmetic?'number':'boolean'};
    }return a;
  }
  function conditional(){
    if(++depth>50)throw Error('Expression nesting is too deep.');
    let a=binary(1);
    if(peek()==='?'){take();const yes=conditional();expect(':');const no=conditional();if(a.type!=='boolean'||yes.type!==no.type)throw Error('A conditional requires a boolean condition and branches with the same type.');a={kind:'conditional',a,yes,no,type:yes.type};}
    depth--;return a;
  }
  const tree=conditional();if(pos!==tokens.length)throw Error('Unexpected token: '+peek());return tree;
}
function safeExpression(tree,lang){
  const py=lang==='Python',jq=lang==='jq',perl=lang==='Perl',cpp=lang==='C++';
  function emit(n){
    if(n.kind==='parameter')return perl||jq?'$'+n.name:n.name;
    if(n.kind==='literal')return n.type==='boolean'?(py?(n.value?'True':'False'):perl?(n.value?'1':'0'):String(n.value)):(cpp?String(n.value)+(Number.isInteger(n.value)?'.0':''):String(n.value));
    if(n.kind==='conditional'){
      const a=emit(n.a),yes=emit(n.yes),no=emit(n.no);
      return py?'('+yes+' if '+a+' else '+no+')':jq?'(if '+a+' then '+yes+' else '+no+' end)':'('+a+' ? '+yes+' : '+no+')';
    }
    if(n.kind==='unary'){
      const a=emit(n.a);
      if(n.operator==='!')return py?'(not '+a+')':jq?'('+a+' | not)':'(!'+a+')';
      return jq?'(('+a+' | -.) | checked)':'checked(-'+a+')';
    }
    const a=emit(n.a),b=emit(n.b),o=n.operator;
    if(o==='/')return jq?'(('+a+') as $left | ('+b+') as $right | if $right == 0 then error("Division by zero") else ($left / $right | checked) end)':'checked_div('+a+', '+b+')';
    if(['+','-','*'].includes(o))return jq?'(('+a+' '+o+' '+b+') | checked)':'checked('+a+' '+o+' '+b+')';
    const sym=py||jq?({'&&':'and','||':'or'}[o]||o):lang==='JavaScript'||lang==='TypeScript'?({'==':'===','!=':'!=='}[o]||o):o;
    return '('+a+' '+sym+' '+b+')';
  }
  return emit(tree);
}
// C cannot throw exceptions. Compile each expression into sequential, checked
// statements, keeping lazy conditionals and boolean short-circuit semantics.
function emitC(name,args,tree){
  let serial=0;
  const ct=t=>t==='number'?'double':'bool';
  const out=['#include <stdbool.h>','#include <math.h>','#include <stddef.h>','','/* Returns 1 on success, 0 on invalid input or arithmetic failure. */','int '+name+'('+[...[...args].map(([k,t])=>ct(t)+' '+k),ct(tree.type)+' *out_value'].join(', ')+') {','    if (out_value == NULL) return 0;'];
  for(const [k,t] of args)if(t==='number')out.push('    if (!isfinite('+k+')) return 0;');
  const write=(level,s)=>out.push('    '.repeat(level)+s);
  function visit(n,level){
    if(n.kind==='parameter')return n.name;
    if(n.kind==='literal')return n.type==='boolean'?String(n.value):String(n.value)+(Number.isInteger(n.value)?'.0':'');
    const a=visit(n.a,level),v='opv_'+(++serial);
    write(level,ct(n.type)+' '+v+';');
    if(n.kind==='conditional'){
      write(level,'if ('+a+') {');const yes=visit(n.yes,level+1);write(level+1,v+' = '+yes+';');write(level,'} else {');const no=visit(n.no,level+1);write(level+1,v+' = '+no+';');write(level,'}');
    }else if(n.kind==='unary'){
      write(level,v+' = '+n.operator+'('+a+');');
    }else if(n.operator==='&&'||n.operator==='||'){
      const and=n.operator==='&&';
      write(level,'if ('+(and?a:'!('+a+')')+') {');const b=visit(n.b,level+1);write(level+1,v+' = '+b+';');write(level,'} else {');write(level+1,v+' = '+(and?'false':'true')+';');write(level,'}');
    }else{
      const b=visit(n.b,level);
      if(n.operator==='/')write(level,'if ('+b+' == 0.0) return 0;');
      write(level,v+' = '+a+' '+n.operator+' '+b+';');
    }
    if(n.type==='number')write(level,'if (!isfinite('+v+')) return 0;');
    return v;
  }
  const value=visit(tree,1);out.push('    *out_value = '+value+';','    return 1;','}');return out.join('\n');
}
function emit(name,args,tree,lang){
  if(lang==='C')return emitC(name,args,tree);
  const expression=safeExpression(tree,lang),parameters=[...args.keys()],py=lang==='Python',ts=lang==='TypeScript',cpp=lang==='C++',perl=lang==='Perl',jq=lang==='jq';
  const types=t=>cpp?t==='number'?'double':'bool':py?t==='number'?'float':'bool':t;
  const type=types(tree.type);
  if(py){
    return ['import math','','def '+name+'('+parameters.map(k=>k+': '+types(args.get(k))).join(', ')+') -> '+type+':',
      '    def checked(v):','        if not math.isfinite(v): raise OverflowError("Non-finite result")','        return v',
      '    def checked_div(a, b):','        if b == 0: raise ZeroDivisionError("Division by zero")','        return checked(a / b)',
      ...parameters.map(k=>args.get(k)==='number'?'    if isinstance('+k+', bool) or not isinstance('+k+', (int, float)) or not math.isfinite('+k+'): raise ValueError("Expected finite number: '+k+'")':'    if not isinstance('+k+', bool): raise TypeError("Expected boolean: '+k+'")'),
      '    return '+expression].join('\n');
  }
  if(cpp){
    return ['#include <cmath>','#include <stdexcept>','',type+' '+name+'('+parameters.map(k=>types(args.get(k))+' '+k).join(', ')+') {',
      '    auto checked = [](double v) { if (!std::isfinite(v)) throw std::overflow_error("Non-finite result"); return v; };',
      '    auto checked_div = [&](double a, double b) { if (b == 0) throw std::domain_error("Division by zero"); return checked(a/b); };',
      ...parameters.filter(k=>args.get(k)==='number').map(k=>'    if (!std::isfinite('+k+')) throw std::invalid_argument("Expected finite number: '+k+'");'),
      '    return '+expression+';','}'].join('\n');
  }
  if(perl){
    // Perl represents booleans as 0 and 1. Validate inputs rather than silently coercing values.
    return ['use strict;','use warnings;','use Scalar::Util qw(looks_like_number);','use POSIX qw(isfinite);',
      'sub '+name+' {','    my ('+parameters.map(k=>'$'+k).join(', ')+') = @_;',
      '    my $checked = sub { my ($v)=@_; die "Non-finite result" unless isfinite($v); return $v; };',
      '    my $checked_div = sub { my ($a,$b)=@_; die "Division by zero" if $b==0; return $checked->($a/$b); };',
      ...parameters.map(k=>args.get(k)==='number'?'    die "Expected finite number: '+k+'" unless defined($'+k+') && looks_like_number($'+k+') && isfinite($'+k+');':'    die "Expected boolean (0 or 1): '+k+'" unless defined($'+k+') && ($'+k+' eq "0" || $'+k+' eq "1");'),
      '    return '+expression.replace(/\bchecked_div\(/g,'$checked_div->(').replace(/\bchecked\(/g,'$checked->(')+(tree.type==='boolean'?' ? 1 : 0':'')+';','}'].join('\n');
  }
  if(jq){
    return ['def checked: if type=="number" and isfinite then . else error("Non-finite result") end;',
      'def '+name+':','  if type!="object" then error("Expected an input object") else . end',
      ...parameters.map(k=>'  | .'+k+' as $'+k+' | if ($'+k+' | type) != "'+args.get(k)+'"'+(args.get(k)==='number'?' or ($'+k+' | isfinite | not)':'')+' then error("Invalid argument: '+k+'") else . end'),
      '  | '+expression+';','',name].join('\n');
  }
  const parameter=parameters.map(k=>k+(ts?': '+types(args.get(k)):'')).join(', ');
  return ['function '+name+'('+parameter+')'+(ts?': '+type:'')+' {',
    '  function checked(v'+(ts?': number':'')+')'+(ts?': number':'')+' { if (!Number.isFinite(v)) throw new RangeError("Non-finite result"); return v; }',
    '  function checked_div(a'+(ts?': number':'')+', b'+(ts?': number':'')+')'+(ts?': number':'')+' { if (b === 0) throw new RangeError("Division by zero"); return checked(a/b); }',
    ...parameters.map(k=>args.get(k)==='number'?'  if (typeof '+k+' !== "number" || !Number.isFinite('+k+')) throw new TypeError("Expected finite number: '+k+'");':'  if (typeof '+k+' !== "boolean") throw new TypeError("Expected boolean: '+k+'");'),
    '  return '+expression+';','}'].join('\n');
}
export function compileExpression(prompt,lang){
  const m=/^\s*(?:define|write|create|implement)\s+(?:a\s+)?(?:[A-Za-z+]+\s+)?function\s+([A-Za-z][\w]*)\s*\(([^()]*)\)\s*=\s*([\s\S]+)$/i.exec(prompt);
  if(!m)return null;
  if(!expressionLanguages.includes(lang))return {error:'The typed expression compiler currently supports Python, JavaScript, TypeScript, C, C++, Perl and jq.'};
  try{
    if(!identifier(m[1]))throw Error('Choose a non-reserved function name.');
    const pairs=m[2].trim()?m[2].split(',').map(x=>/^\s*([A-Za-z][\w]*)(?:\s*:\s*(number|boolean))?\s*$/.exec(x)):[];
    if(pairs.length>24||pairs.some(p=>!p||!identifier(p[1])))throw Error('Declare up to 24 distinct number or boolean parameters.');
    const args=new Map(pairs.map(p=>[p[1],p[2]||'number']));
    if(args.size!==pairs.length||args.has(m[1]))throw Error('Parameter names must be distinct and differ from the function name.');
    const tree=parse(m[3],args),code=emit(m[1],args,tree,lang);
    return {code,lang,summary:'Compiled your typed expression and conditional logic to '+lang+'. Return type: '+tree.type+'. '+(lang==='C'?'The C function returns a success flag and writes the result to its output pointer. ':'')+'Arithmetic rejects zero division and non-finite results; test with your own inputs.'};
  }catch(error){return {error:error.message};}
}

export {parse as parseExpression};
