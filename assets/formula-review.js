/* K-Market v60 (2026-12-30) — 「내 검색식과 자동 복기」 프로필 · 복기 모듈
 *
 * ■ 역할
 *   ① 기본식 A/B/C 와 기기에 저장한 개인 검색식(최대 20개, localStorage)으로 홈 후보(최대 3종목)를 거른다.
 *      - A = 황금봉 3선 위 + 5·10일선 눌림 · B = A + 주땡이 · C = B + 노란신호 · 홈 전체 = 위험 제외 후 필터 전 후보
 *      - 개인 검색식 이름·설정은 이 브라우저(localStorage km-mycond-v1)에만 둔다 — 공개 자료에 넣지 않는다.
 *   ② 공통 포착 기록(data/formula_review.json · scripts/formula_journal.py 가 쌓음)을 검색식별로 복기한다.
 *      - 포착 = 그날 그 검색식이 처음 충족된 시점 1건 (같은 종목·같은 날·같은 식 중복 없음)
 *      - D+N 기준일 = 지수 일봉이 기록된 포착일 이후 N번째(1·3·5) 거래일 · 종가 없음/거래량 0 = 누락
 *      - 가격 변화율 = (종가 / 포착가 − 1) × 100 · 상승 비율은 보합도 분모에 포함 · 표본이 없으면 대시
 *      - 대상은 기존 위험 제외·순위를 거친 홈 후보 최대 3개다 (전 종목 백테스트가 아니다)
 *   ③ 화면(assets/app.js)은 KM_FORMULAS.home / review / bind 만 쓴다.
 *      판정(조건·수치)은 assets/conditions.js(KM_COND)의 evaluateItem, 검색식 프로필·통계는 이 모듈이 맡는다.
 */
/* K-Market v60 · 기기별 검색식과 공통 스냅샷 복기 */
(function(root,C){
  "use strict";
  if (!C) return;
  const periods = [1,3,5], ids = C.activeDefs.map(d => d.id);
  const txt = value => String(value ?? "").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const finite = Number.isFinite, money = v => finite(v) ? v.toLocaleString("ko-KR")+"원" : "미확인";
  const change = v => finite(v) ? Math.abs(v)<0.005?"0.00%":(v>0?"+":"")+v.toFixed(2)+"%" : "—";
  const dateLabel = stamp => txt(String(stamp || "").slice(0,16).replace("T"," "));
  const params = C.SCHEMA.params;
  const selected = keys => Object.fromEntries(ids.map(id => [id,keys.includes(id)]));
  const builtins = [
    ["A", "황금봉 + 눌림", ["gold3","pull510"]],
    ["B", "A + 주땡이", ["gold3","pull510","orange"]],
    ["C", "B + 노란신호", ["gold3","pull510","orange","yellow"]]
  ].map(([id,name,keys])=>({id,name,active:selected(keys),params:{...params},preset:true}));
  const baseline = {id:"all",name:"홈 전체",active:selected([]),params:{...params},preset:true};
  function profiles(state=C.load()){
    return [...builtins, ...state.saved.filter(f => !["A","B","C","all"].includes(f.id) &&
      ids.some(id=>f.active[id]===true)).map(f => ({
        ...f, preset:false, active:selected(ids.filter(id=>f.active[id]===true)),
        params:{...params,orange_rsi_max:finite(f.params?.orange_rsi_max)?f.params.orange_rsi_max:14}
      }))];
  }
  function activeProfile(s, list=profiles(s)){
    const same=f=>ids.every(id=>f.active[id]===s.active[id]) &&
      (!s.active.orange || f.params.orange_rsi_max===s.params.orange_rsi_max);
    return list.find(f=>f.id===s.selectedId && same(f)) || list.find(same);
  }
  function summary(f){
    if (f.id==="all") return "위험 제외 후 선정한 홈 후보 전체";
    return C.activeDefs.filter(d=>f.active[d.id]).map(d=>
      d.id==="orange"?`5봉 최저 RSI ≤ ${f.params.orange_rsi_max}`:
      d.id==="yellow"?"노란신호 동시 확정":d.short).join(" + ");
  }
  function apply(id){
    const s=C.load(), f=profiles(s).find(one=>one.id===id);
    if(!f) return false;
    C.save({...s,active:{...f.active},params:{...f.params},selectedId:id});
    return true;
  }
  function edit(action,name,id,threshold){
    const s=C.load(), chosen=profiles(s).find(f=>f.id===id && !f.preset);
    if(action==="remove" && chosen){
      s.saved=s.saved.filter(f=>f.id!==id);
      if(s.selectedId===id)s.selectedId="";
      C.save(s);
      return {ok:true};
    }
    const label=String(name||"").trim().replace(/\s+/g," ");
    if(!label || label.length>40)return {error:"검색식 이름을 1~40자로 입력해 주세요."};
    if(s.saved.some(f=>f.name===label && !(action==="rename" && f.id===id)) ||
        [...builtins,baseline].some(f=>[f.id,f.name].includes(label)))
      return {error:"이미 쓰는 이름입니다. 다른 이름으로 저장해 주세요."};
    if(action==="rename" && chosen){
      s.saved=s.saved.map(f=>f.id===id?{...f,name:label}:f);
      C.save(s);
      return {ok:true,id};
    }
    if(action!=="add")return {error:"검색식을 찾지 못했습니다."};
    if(!ids.some(k=>s.active[k]))return {error:"조건을 하나 이상 선택해 주세요."};
    if(s.saved.length>=20)return {error:"검색식은 20개까지 저장됩니다. 사용하지 않는 검색식을 먼저 삭제해 주세요."};
    const limit=threshold==null?s.params.orange_rsi_max:Number(threshold);
    if(s.active.orange && (!finite(limit) || limit<=0 || limit>100))return {error:"RSI 기준은 0 초과 100 이하로 입력하세요."};
    s.params={...params,orange_rsi_max:s.active.orange?limit:14};
    const f=C.saveFormula(label,s);
    return {ok:true,id:f.id};
  }

  // Index sessions, not individual stocks' quote days, determine D+N.
  function outcome(log, positions, item, day, horizon) {
    const index=positions.get(day);
    if(index==null && log.sessions.at(-1)>day) return {status:"calendar",label:"거래일 미확인"};
    const target=index==null?null:log.sessions[index+horizon];
    if(!target)return {status:"pending",label:"대기"};
    const px=log.closes[target]?.[item.code];
    if(!finite(px)||px<=0)return {date:target,status:"missing",label:"종가 누락"};
    return {date:target,status:"done",close:px,returnPct:(px/item.price-1)*100};
  }
  function stats(hits,horizon){
    const values=hits.map(h=>h.results[horizon]).filter(r=>r.status==="done").map(r=>r.returnPct);
    const n=values.length, up=values.filter(x=>x>0).length;
    const waiting=hits.filter(h=>h.results[horizon].status==="pending").length;
    return {total:hits.length,n,up,waiting,missing:hits.length-n-waiting,
      mean:n?values.reduce((a,b)=>a+b,0)/n:null, positive:n?100*up/n:null};
  }
  function evaluate(log, formulas=profiles()){
    if(!log || log.version!==1 || !Array.isArray(log.frames) || !Array.isArray(log.sessions) || !log.closes) return null;
    const sessions=[...new Set(log.sessions.filter(d=>/^\d{4}-\d\d-\d\d$/.test(d)))].sort();
    const positions=new Map(sessions.map((d,i)=>[d,i])), data={...log,sessions};
    const groups=[...formulas,baseline].map(f=>({f,records:new Map()}));
    const frames=log.frames.filter(x=>typeof x?.at==="string"&&Array.isArray(x.items)).slice().sort((a,b)=>a.at.localeCompare(b.at));
    for(const {at,items} of frames){
      const day=at.slice(0,10);
      for(const it of items){
        if(!it?.code || !finite(it.price) || it.price<=0 || (it.quote_at && it.quote_at.slice(0,10)!==day))continue;
        const key=day+"/"+it.code;
        const cache=new Map();
        let results;
        for(const {f,records} of groups){
          if(records.has(key))continue;
          const k=f.params.orange_rsi_max;
          if(!cache.has(k))cache.set(k,C.evaluateItem(it,f,{asOf:at}).checks);
          const checks=cache.get(k);
          if(ids.some(id=>f.active[id] && checks[id].state!=="pass"))continue;
          results ||= Object.fromEntries(periods.map(n=>[n,outcome(data,positions,it,day,n)]));
          records.set(key,{at,it,checks,results});
        }
      }
    }
    const comparison=groups.map(({f,records})=>{
      const hits=[...records.values()].reverse();
      return {f,hits,stats:Object.fromEntries(periods.map(n=>[n,stats(hits,n)]))};
    });
    return {comparison,count:frames.length,start:frames[0]?.at,last:frames.at(-1)?.at,settled:sessions.at(-1),
      skipped:frames.reduce((sum,frame)=>sum+(Number(frame.skipped)||0),0)};
  }
  const message=()=>C.sessionOnly()?'<p class="fr-warn" role="alert">기기에 저장하지 못해 지금 열어 둔 화면에서만 유지됩니다.</p>':"";
  const note="같은 종목은 검색식별로 하루 첫 포착만 셉니다. 포착가에서 해당 거래일 종가까지의 가격 변화이며 실제 체결·수수료·세금은 반영하지 않습니다.";
  const quote = it=>finite(it.price)?money(it.price):"미확인";
  function home(items,asOf,s=C.load()){
    const list=profiles(s),current=activeProfile(s,list);
    const count=f=>items.filter(it=>C.evaluateItem(it,f,{asOf}).matched).length;
    const customs=list.filter(f=>!f.preset);
    return `<section class="fr fr-home" data-fr-home aria-label="검색식 저장 및 불러오기">
      <div class="fr-head"><b>내 검색식</b><a href="#/formula">자동 복기 보기 ›</a></div>
      <div class="fr-presets">${builtins.map(f=>`<button type="button" data-fr-use="${f.id}" aria-pressed="${current?.id===f.id}" title="${txt(summary(f))}">
        <span><b>${f.id}</b><strong>${count(f)}종목</strong></span><small>${f.name}</small></button>`).join("")}</div>
      ${customs.length?`<div class="fr-saved"><select data-fr-pick aria-label="저장한 나의 검색식"><option value="">저장한 검색식 ${customs.length}개</option>
        ${customs.map(f=>`<option value="${txt(f.id)}" ${f.id===current?.id?"selected":""}>${txt(f.name)} · ${count(f)}종목</option>`).join("")}</select>
        ${current&&!current.preset?`<button type="button" data-fr-rename="${txt(current.id)}">이름 변경</button><button type="button" data-fr-remove="${txt(current.id)}">삭제</button>`:""}</div>`:""}
      <div class="fr-caption">${current?`적용 중 <b>${txt(current.preset?current.id:current.name)}</b> · ${txt(summary(current))}`:"체크한 조건으로 새 검색식을 만들 수 있습니다."}</div>
      <details class="fr-editor"><summary>＋ 지금 조건 저장</summary>
      <form data-fr-save>
        <input name="name" aria-label="새 검색식 이름" maxlength="40" placeholder="예) 오전 눌림" required autocomplete="off">
        ${s.active.orange?`<label>RSI 상한 <input type="number" min="0.1" max="100" step="0.1" name="rsi" value="${txt(s.params.orange_rsi_max)}"></label>`:""}
        <button type="submit">저장</button><span role="alert" data-fr-error></span>
      </form><small>이 브라우저에 최대 20개까지 저장합니다. ${s.active.orange?"RSI 상한을 바꾸면 내 검색식에만 적용됩니다.":""}</small></details>
      ${message()}</section>`;
  }

  let horizon=1, focused=null, limit=15;
  const color=x=> !finite(x)||x===0?"":x>0?"fr-up":"fr-down";
  const verdict={pass:"충족",fail:"미충족",provisional:"잠정",unknown:"미확인"};
  function card(hit,f){
    const {it,checks}=hit;
    const active=ids.filter(k=>f.active[k]);
    const remaining=C.activeDefs.filter(d=>!active.includes(d.id) && checks[d.id].state!=="pass");
    return `<details class="fr-record"><summary><span class="fr-head"><b>${txt(it.name)} <small>${txt(it.code)}</small></b><small>${dateLabel(hit.at)}</small></span>
       <span class="fr-flow"><span>포착가<b>${quote(it)}</b></span>${periods.map(n=>{
         const r=hit.results[n];
         return `<span>D+${n}<b class="${color(r.returnPct)}">${txt(r.label || change(r.returnPct))}</b></span>`;
       }).join("")}</span></summary>
       <div class="fr-body">${it.quote_at?`가격 기준 ${dateLabel(it.quote_at)} · `:""}${txt(summary(f))}
       ${C.activeDefs.map(d=>`<p><b>${d.short} · ${verdict[checks[d.id].state]}</b> ${txt(checks[d.id].detail)}</p>`).join("")}
       <p>${remaining.length?"추가 확인 · "+remaining.map(d=>d.short).join(" / "):"선택 조건 충족"}</p>
       ${periods.map(n=>{const r=hit.results[n];return `<p>D+${n}　${txt(r.date||"")} ${txt(r.label||money(r.close)+" · "+change(r.returnPct))}</p>`;}).join("")}</div></details>`;
  }
  function review(result){
    const title=`<div class="fr-head"><h2>검색식 자동 복기</h2><a href="#/">오늘의 후보 ›</a></div>`;
    if(!result?.count)return `<section class="card section fr">${title}<p>아직 포착 기록이 없습니다. 다음 검색부터 홈 후보를 기록합니다.</p>
      <small>수집 파일이 없거나 열리지 않을 때에도 통계를 표시하지 않습니다.</small></section>`;
    const groups=result.comparison;
    const chosen=groups.find(x=>x.f.id===(focused||activeProfile(C.load())?.id))||groups[0];
    const {f,hits}=chosen,s=chosen.stats[horizon];
    return `<section class="card section fr fr-review" data-fr-review>${title}
      <div class="fr-caption">${txt(result.start.slice(0,10))} ~ ${dateLabel(result.last)} KST · 검색 ${result.count}회<br>종가 기준 ${txt(result.settled||"자료 대기")}${result.skipped?` · 시점 불일치 ${result.skipped}건 제외`:""}</div>
      <div class="fr-period" role="group" aria-label="비교할 거래일">${periods.map(n=>`<button type="button" data-fr-n="${n}" aria-pressed="${horizon===n}">D+${n} 거래일</button>`).join("")}</div>
      <p class="fr-caption">검색식을 누르면 아래에 종목별 포착 내역이 열립니다.</p>
      <div class="fr-grid fr-th"><span>검색식</span><span>포착</span><span>확인</span><span>상승 비율</span><span>평균 등락</span></div>
      ${groups.map(({f:line,stats:all})=>{const a=all[horizon];return `<button type="button" class="fr-grid" data-fr-group="${txt(line.id)}" aria-pressed="${line.id===f.id}">
        <span>${txt(line.preset&&line.id!=="all"?line.id:line.name)}</span><span>${a.total}건</span><span>${a.n}건</span><span>${a.n?a.positive.toFixed(1)+"%":"—"}</span><span class="${color(a.mean)}">${change(a.mean)}</span></button>`;}).join("")}
      <p class="fr-caption">A는 황금봉과 눌림, B는 A에 주땡이 추가, C는 B에 노란신호 추가입니다.<br>홈 전체는 위험 종목을 제외한 필터 적용 전 후보입니다. 저장 전 자료도 현재 조건으로 다시 비교합니다.</p>
      <div class="fr-detail"><div class="fr-head"><b>${txt(f.preset&&f.id!=="all"?"검색식 "+f.id:f.name)} · ${s.total}건</b>${f.id!=="all"?`<button type="button" data-fr-back="${txt(f.id)}">홈에 적용</button>`:""}</div>
        <div>${txt(summary(f))}</div><p>D+${horizon} 확인 ${s.n}건 중 상승 ${s.up}건 · 대기 ${s.waiting}건 · 누락 ${s.missing}건</p>
        ${!s.n?`<small>${s.total?"종가가 확인되면 평균을 표시합니다.":"이 기간에 조건이 맞은 종목이 없습니다."}</small>`:""}</div>
      ${hits.slice(0,limit).map(hit=>card(hit,f)).join("")}
      ${hits.length>limit?`<button type="button" class="fr-more" data-fr-more>기록 더 보기 · ${hits.length-limit}건 남음</button>`:""}
      <details class="fr-info"><summary>복기 기준과 주의점</summary>
        <p>${note}</p><p>저장 전 기록도 현재 검색식으로 다시 비교합니다. 같은 종목이 여러 식에 각각 포함될 수 있습니다. 상승 비율과 평균은 종가가 확인된 건만 집계하며 보합은 상승에서 제외합니다.</p>
        <p>실제 지수 일봉이 있는 거래일을 셉니다. ‘대기’는 아직 기준일이 오지 않았거나 종가 수집 전이고, ‘누락’은 거래일 또는 종가 확인이 필요한 경우입니다. 노란신호는 K-Market의 근사 기준입니다.</p>
      </details></section>`;
  }
  function bind(container,redraw,model){
    const homeEl=container.querySelector("[data-fr-home]"),reviewEl=container.querySelector("[data-fr-review]");
    const use=id=>{if(apply(id)){focused=id;limit=15;redraw();}};
    if(homeEl){
      homeEl.querySelectorAll("[data-fr-use]").forEach(b=>b.onclick=()=>use(b.dataset.frUse));
      const select=homeEl.querySelector("[data-fr-pick]");
      if(select)select.onchange=()=>{if(select.value)use(select.value);};
      const form=homeEl.querySelector("[data-fr-save]");
      form.onsubmit=ev=>{
        ev.preventDefault();
        const res=edit("add",form.elements.name.value,null,form.elements.rsi?.value);
        if(res.error)form.querySelector("[data-fr-error]").textContent=res.error;
        else {focused=res.id;limit=15;redraw();}
      };
      const rename=homeEl.querySelector("[data-fr-rename]"),remove=homeEl.querySelector("[data-fr-remove]");
      if(rename)rename.onclick=()=>{
        const f=profiles().find(v=>v.id===rename.dataset.frRename);
        if(!f)return;
        const name=root.prompt("새 검색식 이름",f.name);
        if(name==null)return;
        const res=edit("rename",name,f.id);
        if(res.error)root.alert(res.error);else redraw();
      };
      if(remove)remove.onclick=()=>{
        const id=remove.dataset.frRemove;
        if(root.confirm("이 검색식을 기기에서 삭제할까요? 공통 포착 기록은 유지됩니다.")){
          edit("remove","",id);focused=null;redraw();
        }
      };
    }
    if(reviewEl){
      const refresh=()=>{
        const section=reviewEl.parentNode;
        section.innerHTML=review(model);
        bind(section,redraw,model);
      };
      reviewEl.querySelectorAll("[data-fr-n]").forEach(b=>b.onclick=()=>{horizon=Number(b.dataset.frN);refresh();});
      reviewEl.querySelectorAll("[data-fr-group]").forEach(b=>b.onclick=()=>{focused=b.dataset.frGroup;limit=15;refresh();});
      const back=reviewEl.querySelector("[data-fr-back]"),more=reviewEl.querySelector("[data-fr-more]");
      if(more)more.onclick=()=>{limit+=15;refresh();};
      if(back)back.onclick=()=>{if(apply(back.dataset.frBack))root.location.hash="#/";};
    }
  }
  const api={profiles,activeProfile,apply,edit,stats,evaluate,home,review,bind,summary};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else root.KM_FORMULAS=api;
})(typeof window!=="undefined"?window:globalThis,
  typeof module!=="undefined"&&module.exports?require("./conditions.js"):window.KM_COND);
