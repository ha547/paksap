// Additional code emitters for the typed numeric IR in composer.mjs.
// No source from the prompt is inserted except validated identifiers and numeric constants.
export const portableLanguages=['C++','Perl','jq'];
const arithmetic=new Set(['multiply','add','subtract','divide','square','absolute']);
const opText={filterGt:'>',filterLt:'<',filterGe:'>=',filterLe:'<=',multiply:'*',add:'+',subtract:'-',divide:'/'};
const expr=(h,x,lang)=>{
  if(h.op==='square')return x+' * '+x;
  if(h.op==='absolute')return lang==='C++'?'std::abs('+x+')':lang==='Perl'?'abs('+x+')':'('+x+' | fabs)';
  if(h.op==='filterEven'||h.op==='filterOdd'){
    const rem=lang==='C++'?'std::fmod('+x+',2.0)':lang==='Perl'?'fmod('+x+',2)':'('+x+' - (('+x+' / 2) | trunc) * 2)';
    return rem+(h.op==='filterEven'?' == 0':' != 0');
  }
  if(h.op==='filterPositive'||h.op==='filterNegative'||h.op==='filterNonzero')return x+({filterPositive:' > 0',filterNegative:' < 0',filterNonzero:' != 0'}[h.op]);
  return x+' '+opText[h.op]+' ('+String(h.v)+')';
};
const cppReserved=new Set('alignas alignof and and_eq asm auto bitand bitor bool break case catch char char8_t char16_t char32_t class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while xor xor_eq std main solve_result values result scalar x item middle seen stream i'.split(' '));
const perlReserved=new Set('sub my our local foreach for while until if elsif else unless do package use require no return print say shift pop push splice map grep sort reverse join split scalar undef defined die eval exit next last redo goto state open close abs int keys values each length isfinite fmod looks_like_number input result scalar x item middle seen stream i'.split(' '));
const jqReserved=new Set('def as if then else elif end reduce foreach try catch label break null true false and or not import include module empty input inputs map select length sort reverse unique add min max tostring tonumber type error isfinite fabs values keys first last range'.split(' '));
function cpp(p){
  if(cppReserved.has(p.name))return {error:'Choose a non-reserved C++ function name.'};
  const ret={list:'std::vector<double>',number:'double',text:'std::string'}[p.output];
  const out=['#include <algorithm>','#include <cmath>','#include <iomanip>','#include <limits>','#include <numeric>','#include <sstream>','#include <stdexcept>','#include <string>','#include <unordered_set>','#include <vector>','',ret+' '+p.name+'(const std::vector<double>& values) {','    auto result = values;','    for (double x : result) if (!std::isfinite(x)) throw std::invalid_argument("Expected finite numbers");'];
  let list=true;
  for(const h of p.steps){
    const op=h.op,e=expr(h,'x','C++');
    if(op.startsWith('filter'))out.push('    result.erase(std::remove_if(result.begin(), result.end(), [](double x) { return !('+e+'); }), result.end());');
    else if(arithmetic.has(op))out.push(list?'    for (double& x : result) { x = '+e+'; if (!std::isfinite(x)) throw std::overflow_error("Non-finite result"); }':'    { double x = scalar; scalar = '+e+'; if (!std::isfinite(scalar)) throw std::overflow_error("Non-finite result"); }');
    else if(op==='deduplicate')out.push('    { std::unordered_set<double> seen; result.erase(std::remove_if(result.begin(), result.end(), [&](double x) { return !seen.insert(x).second; }), result.end()); }');
    else if(op==='sortAsc'||op==='sortDesc')out.push('    std::sort(result.begin(), result.end()'+(op==='sortDesc'?', [](double a,double b){ return a>b; }':'')+');');
    else if(op==='reverse')out.push('    std::reverse(result.begin(),result.end());');
    else if(op==='csv'){out.push('    std::ostringstream stream;','    stream << std::setprecision(std::numeric_limits<double>::max_digits10);','    for (std::size_t i=0;i<result.size();++i) { if(i) stream << ","; stream << result[i]; }','    return stream.str();');list=false;}
    else {
      if(!['sum','count'].includes(op))out.push('    if (result.empty()) throw std::domain_error("Reduction requires at least one number");');
      if(op==='sum'||op==='average')out.push('    double scalar = std::accumulate(result.begin(),result.end(),0.0)'+(op==='average'?' / static_cast<double>(result.size())':'')+';');
      else if(op==='count')out.push('    double scalar = static_cast<double>(result.size());');
      else if(op==='minimum'||op==='maximum')out.push('    double scalar = *std::'+(op==='minimum'?'min_element':'max_element')+'(result.begin(), result.end());');
      else out.push('    std::sort(result.begin(),result.end());','    std::size_t middle = result.size()/2;','    double scalar = result.size()%2 ? result[middle] : (result[middle-1]+result[middle])/2.0;');
      out.push('    if (!std::isfinite(scalar)) throw std::overflow_error("Non-finite result");');list=false;
    }
  }
  if(p.output!=='text')out.push('    return '+(list?'result':'scalar')+';');
  return {code:out.concat('}').join('\n')};
}
function perl(p){
  if(perlReserved.has(p.name))return {error:'Choose a non-reserved Perl function name.'};
  const out=['use strict;','use warnings;','use Scalar::Util qw(looks_like_number);','use POSIX qw(isfinite fmod);','','sub '+p.name+' {','    my ($values) = @_;','    die "Expected an array reference with finite numbers" unless ref($values) eq "ARRAY";','    for my $x (@$values) { die "Expected finite numbers" unless defined($x) && looks_like_number($x) && isfinite($x); }','    my @result = map { 0 + $_ } @$values;'];
  let list=true;
  for(const h of p.steps){
    const op=h.op,e=expr(h,'$x','Perl');
    if(op.startsWith('filter'))out.push('    @result = grep { my $x = $_; '+e+' } @result;');
    else if(arithmetic.has(op))out.push(list?'    @result = map { my $x = $_; my $v = '+e+'; die "Non-finite result" unless isfinite($v); $v } @result;':'    { my $x = $scalar; $scalar = '+e+'; die "Non-finite result" unless isfinite($scalar); }');
    else if(op==='deduplicate')out.push('    { my %seen; @result = grep { !$seen{$_}++ } @result; }');
    else if(op==='sortAsc'||op==='sortDesc')out.push('    @result = sort { '+(op==='sortDesc'?'$b <=> $a':'$a <=> $b')+' } @result;');
    else if(op==='reverse')out.push('    @result = reverse @result;');
    else if(op==='csv'){out.push('    return join(",", @result);');list=false;}
    else {
      if(!['sum','count'].includes(op))out.push('    die "Reduction requires at least one number" unless @result;');
      if(op==='sum'||op==='average')out.push('    my $scalar = 0; $scalar += $_ for @result;'+(op==='average'?' $scalar /= scalar(@result);':''));
      else if(op==='count')out.push('    my $scalar = scalar @result;');
      else if(op==='minimum'||op==='maximum')out.push('    my $scalar = $result[0]; for my $v (@result) { $scalar = $v if $v '+(op==='minimum'?'<':'>')+' $scalar; }');
      else out.push('    @result = sort { $a <=> $b } @result;','    my $middle = int(@result/2);','    my $scalar = @result % 2 ? $result[$middle] : ($result[$middle-1]+$result[$middle])/2;');
      out.push('    die "Non-finite result" unless isfinite($scalar);');list=false;
    }
  }
  if(p.output!=='text')out.push('    return '+(list?'\\@result':'$scalar')+';');
  return {code:out.concat('}').join('\n')};
}
function jq(p){
  if(jqReserved.has(p.name))return {error:'Choose a non-reserved jq function name.'};
  const out=['def '+p.name+':','  if type != "array" then error("Expected an array")','  elif all(.[]; type == "number" and isfinite) then .','  else error("Expected finite numbers") end'];
  let list=true;
  for(const h of p.steps){
    const op=h.op,e=expr(h,'.','jq');
    if(op.startsWith('filter'))out.push('  | map(select('+e+'))');
    else if(arithmetic.has(op))out.push('  | '+(list?'map(('+e+') | if isfinite then . else error("Non-finite result") end)':'('+e+') | if isfinite then . else error("Non-finite result") end'));
    else if(op==='deduplicate')out.push('  | reduce .[] as $item ([]; if index($item)!=null then . else .+[$item] end)');
    else if(op==='sortAsc'||op==='sortDesc')out.push('  | sort'+(op==='sortDesc'?' | reverse':''));
    else if(op==='reverse')out.push('  | reverse');
    else if(op==='csv'){out.push('  | map(tostring) | join(",")');list=false;}
    else {
      if(!['sum','count'].includes(op))out.push('  | if length==0 then error("Reduction requires at least one number") else . end');
      if(op==='sum')out.push('  | (add // 0)');
      else if(op==='average')out.push('  | add / length');
      else if(op==='count')out.push('  | length');
      else if(op==='minimum'||op==='maximum')out.push('  | '+(op==='minimum'?'min':'max'));
      else out.push('  | sort | (length/2|floor) as $middle | if length%2==1 then .[$middle] else (.[$middle-1]+.[$middle])/2 end');
      out.push('  | if isfinite then . else error("Non-finite result") end');list=false;
    }
  }
  return {code:out.join('\n')+';\n\n'+p.name};
}
export function portableCode(p,lang){
  if(lang==='C++')return cpp(p);
  if(lang==='Perl')return perl(p);
  if(lang==='jq')return jq(p);
  return null;
}
