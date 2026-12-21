// Fixed CSS-pixel artboards. The viewer moves a single parent layer.
const I = name => icons[name] || ''
const picture = (name,alt='') => '<img draggable="false" src="assets/'+name+'.jpg" alt="'+alt+'">'
const mountain = '<svg viewBox="0 0 56 36" width="52" height="35" fill="currentColor"><path d="M0 35 20 1h10L10 35zm15 0L34 3l20 32H43L34 20l-9 15z"/></svg>'
const roam = '<strong class="roam"><img draggable="false" alt="" src="systems/roam/summit.svg">Roam</strong>'
const locationMark = '<img draggable="false" alt="" src="systems/roam/map-pin.svg">'
const directions = ['valley','summit','clouds']
const routes = [['highlands','Iceland','The Highlands'],['rockies','Canada','Rocky Mountains'],['paine','Chile','Patagonia']]
const itineraries=[
  ['Iceland','Walk between volcanic ridges and hot springs on the Laugavegur trail.','6 days','June – September'],
  ['Canada','Follow the shore of Moraine Lake and climb above the tree line in Banff.','5 days','July – September'],
  ['Chile','Explore the granite spires and glacial lakes of Torres del Paine.','8 days','November – March']
]
const tripButton=(action,content,label='')=>`<button type="button" data-roam="${action}"${label?' aria-label="'+label+'"':''}>${content}</button>`
function website(r,mobile) {
  const image = directions[3-r]
  const dropdown=`<div class="tripMenu">
    ${tripButton('menu',mobile?I('list'):'Destinations '+I('caret-down'),mobile?'Travel menu':'Destinations')}
    <div class="tripOptions" hidden>${routes.map(([,place],i)=>tripButton('trip-'+i,place)).join('')}
      ${mobile?tripButton('plan','Plan a trip'):''}</div></div>`
  return `<div class="roamSite ${mobile?'phone':''}"><div class="hero ${image}">
    ${picture(image,'Mountain landscape')}
    <div class="siteNav">${roam}${mobile?dropdown:`<div>${dropdown}${tripButton('trips','Experiences')}${tripButton('story','Our story')}${tripButton('journal','Journal')}</div>${tripButton('plan','Plan a trip '+I('arrow-up-right'))}`}</div>
    <div class="headline"><div>${['','Find your<br>next trail.','Step into<br>the wild.','Beyond the<br>ordinary.'][r]}</div>
      <p>${r===1?'Guided hikes through the mountains.':'Small-group adventures in the world’s<br>most extraordinary places.'}</p>
      <span data-roam-button>${r===1?'Get started':'Explore trips'}</span></div>
    <div class="heroFoot"><span>${locationMark} ${['','Swiss Alps, Switzerland','Yosemite, USA','Dolomites, Italy'][r]}</span>
    <div><em>01</em><u></u>04 ${tripButton('prev',I('arrow-left'),'Previous landscape')}${tripButton('next',I('arrow-right'),'Next landscape')}</div></div>
  </div><div class="trips"><div>Featured trips ${tripButton('plan',(mobile?'View all':'View all trips')+' '+I('arrow-right'))}</div>
    <section>${routes.map(([img,place,name],i)=>tripButton('trip-'+i,picture(img)+'<span>'+place+'</span><strong>'+name+'</strong>')).join('')}</section></div>
    <section class="tripFinder"><div class="finderHead"><h2>Plan a trip</h2>${tripButton('top','Back to top')}</div>
    <span data-roam-search></span>
    ${routes.map(([img,place,name],i)=>`<article class="destination" data-destination="${i}">${picture(img,name)}<div><small>${place} · ${itineraries[i][2]}</small><h3>${name}</h3><p>${itineraries[i][1]}</p><strong>${itineraries[i][3]}</strong></div></article>`).join('')}
    <p class="emptyTrips" hidden>No trips match this search.</p></section>
    <section class="story"><h2>Our story</h2><p>Roam began with a group of friends and a week on foot in the Dolomites. Today our local guides lead groups of up to eight people.</p></section>
    <section class="journal"><h2>Journal</h2>${picture('ridge','Hiker crossing a ridge')}<h3>A morning above the valley</h3><p>We left the hut at first light. By the time we reached the ridge, the sun had cleared the eastern peaks.</p>${tripButton('top','Back to top')}</section>
  </div>`
}
function wireRoam(frame){
  const page=frame.querySelector('.roamSite')
  const slot=page.querySelector('[data-roam-button]')
  const button=Roam.button({label:slot.textContent,compact:page.classList.contains('phone')})
  button.dataset.roam='trips'
  slot.replaceWith(button)
  page.querySelector('[data-roam-search]').replaceWith(Roam.search())
  const menu=page.querySelector('.tripMenu')
  const trigger=menu.querySelector('button')
  const panel=menu.querySelector('.tripOptions')
  const search=page.querySelector('input')
  const hero=page.querySelector('.hero')
  const landscapes=[[hero.querySelector('img').getAttribute('src'),hero.querySelector('span').textContent],...routes.map(([img,place,name])=>['assets/'+img+'.jpg',name+', '+place])]
  let current=0
  function toggle(open){
    panel.hidden=!open
    trigger.setAttribute('aria-expanded',String(open))
  }
  toggle(false)
  menu.onpointerenter=e=>{if(e.pointerType==='mouse'&&!page.classList.contains('phone'))toggle(true)}
  menu.onpointerleave=e=>{if(e.pointerType==='mouse'&&!menu.contains(document.activeElement))toggle(false)}
  menu.onfocusout=e=>{if(!menu.contains(e.relatedTarget))toggle(false)}
  page.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))toggle(false)})
  const filter=()=>{
    const q=search.value.trim().toLowerCase()
    const rows=page.querySelectorAll('.destination')
    rows.forEach(row=>row.hidden=!row.textContent.toLowerCase().includes(q))
    page.querySelector('.emptyTrips').hidden=Array.from(rows).some(row=>!row.hidden)
  }
  search.addEventListener('input',filter)
  page.addEventListener('click',e=>{
    const key=e.target.closest('[data-roam]')?.dataset.roam
    if(!key)return
    if(key==='menu'){
      toggle(panel.hidden || (e.detail>0&&!page.classList.contains('phone')&&e.pointerType==='mouse'))
      return
    }
    toggle(false)
    if(key==='prev'||key==='next'){
      current=(current+(key==='next'?1:3))%4
      hero.querySelector('img').src=landscapes[current][0]
      hero.querySelector('.heroFoot span').innerHTML=locationMark+' '+landscapes[current][1]
      hero.querySelector('em').textContent='0'+(current+1)
      hero.querySelector('u').style.borderLeftWidth=(current+1)*18+'px'
      return
    }
    if(key.startsWith('trip-')||key==='plan'){search.value='';filter()}
    const selector=key.startsWith('trip-')?'[data-destination="'+key.slice(5)+'"]':({top:'.hero',trips:'.trips',plan:'.tripFinder',story:'.story',journal:'.journal'})[key]
    const target=page.querySelector(selector)
    frame.scrollTo({top:target.offsetTop,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
    if(key==='plan')search.focus({preventScroll:true})
  })
}
const board=(name,w,h,x,y,html,type='html')=>({name,w,h,x,y,html,type})
function siteBoards(r){return [board('Home · Desktop',1280,968,0,0,website(r,false)),board('Home · Mobile',390,968,1370,0,website(r,true))]}
function spread(els,w=960,h=540,gap=90){return els.map(([name,html,type],i)=>board(name,w,h,i%2*(w+gap),Math.floor(i/2)*(h+gap+16),html,type))}
const forme = '<svg viewBox="0 0 120 120" fill="currentColor"><path d="M0 59Q0 0 59 0v59zM61 59Q61 0 120 0v59zM0 120Q0 61 59 61v59zm61 0q0-59 59-59v59z"/></svg>'
function deck(r){
 const color=['','#a8b8ff','#f9cbb1','#cbff67'][r]
 const slide=(n,style,body)=>`<div class="slide ${style}" style="--lime:${color}"><div class="row"><span>${forme}Forma</span><small>Studio introduction &nbsp; / &nbsp; 0${n}</small></div>${body}</div>`
 return spread([
  ['01   Cover',slide(1,'cover',`<h2>${r===3?'Design for<br>the outdoors.':'Studio<br>overview.'}</h2>${forme}<footer>Selected work &nbsp; — &nbsp; 2026</footer>`)],
  ['02   Studio',slide(2,'studio',picture('ridge')+'<h2>Our studio</h2><p>We work with outdoor brands to build identities, campaigns and digital products.</p><footer>Based in Vancouver, Canada</footer>')],
  ['03   Services',slide(3,'services','<h2>What we do</h2><ul><li>Brand strategy</li><li>Visual identity</li><li>Web design</li><li>Art direction</li></ul>')],
  ['04   Case study',slide(4,'case',picture(r===1?'rockies':'hills')+'<h2>Terrain®</h2><footer>Brand identity &nbsp; / &nbsp; Field equipment</footer>')]
 ])
}
function brand(r){
 const color=['','#dfb998','#e5edbf','#e6ff67'][r]
 const logo='<span class="terrain">'+mountain+'Terrain<sup>®</sup></span>'
 return spread([['Primary lockup','<div class="swatch" style="background:'+color+'">'+logo+'</div>'],
 ['Art direction',picture(r===1?'rockies':'hills','Dark green mountain ridges'),'image'],
 ['Type and voice','<div class="blurb"><h3>Built for the field.</h3><p>Use short, direct sentences. Start with the terrain, the weather, or the purpose of the gear.</p><p>Set headlines in Inter Bold. Use DM Mono for coordinates and route data.</p></div>','text'],
 ['Core colors','<div class="palette">'+[color,'#ededdf','#304638','#15211b'].map(c=>'<div style="background:'+c+'">'+c+'</div>').join('')+'</div>']],840,490)
}
function dash(r){
 const curve='M0 215 30 190 54 193 80 149 115 160 150 125 180 151 207 140 223 109 250 114 287 72 300 81 340 85 370 40 390 63 440 91 475 78 515 88 547 50 576 40 617 71 644 62 674 17 711 27 750 10'
 const panel=(dark)=>`<div class="dash ${dark?'night':''}"><div><strong>◒ &nbsp; Orbit</strong>${['Overview','Reports','Customers','Invoices','Products','Settings'].map((s,i)=>'<button type="button">'+I(['squares-four','presentation-chart','chats','file-text','package','gear-six'][i])+s+'</button>').join('')}</div>
 <section><div class="row"><h2>Overview</h2><select aria-label="Reporting period"><option>Last 30 days</option><option>Last 7 days</option><option>Last 90 days</option></select></div><div class="metrics">${['Net revenue','Subscribers','Avg. order value'].map((n,i)=>'<div>'+n+'<h3>'+['$84,320','1,452','$62.10'][i]+'</h3></div>').join('')}</div>
 <article>Revenue <svg viewBox="0 0 750 240"><path d="${curve} V240H0Z" fill="currentColor" opacity=".08"/><path d="${curve}" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/></svg><div class="row"><small>Nov 01</small><small>Nov 15</small><small>Nov 30</small></div></article>
 <div class="row"><h3>Recent transactions</h3><button type="button" class="allInvoices">View all</button></div>${['Field Supply','Waymark','Studio M'].map((n,i)=>'<div class="row line"><b>'+n+'</b> Invoice #010'+(9-i)+'<small>Paid</small> $'+(3200-600*i)+'</div>').join('')}</section></div>`
 return [board('Overview · Light',1090,855,0,0,panel(false)),board('Overview · Dark',1090,855,1180,0,panel(true))].map(b=>({...b,html:b.html.replace('class="dash','style="--series:var(--'+['','graph-teal','graph-coral','graph'][r]+')" class="dash')}))
}
function posters(r){
 return [['sunset','Move early.'],['summit','Stay late.'],['clouds','Get lost.']].map(([im,line],i)=>board('Social 0'+(i+1),640,800,i*712,0,`<div class="poster p${i}">${picture(im)}${roam}<h2>${r===3?line:['On foot.','Up high.','Out here.'][i]}</h2><footer>${r===1?'Field notes':'The alpine series'} &nbsp; / &nbsp; 0${i+1}</footer></div>`))
}
function systemRef(id,version){
  const {digest}=systems.find(s=>s.id===id&&s.version===version)
  return {id,version,digest}
}
const samples=[
 {id:'roam',system:systemRef('roam','1.0.0'),title:'Roam website',tags:['Roam', 'Web'],ageMinutes:2,kind:'Websites',render:siteBoards,versions:['First concept','New cover photo','Alpine collection'],notes:[
  [889,292,0,0,'Keep the ridge visible when we crop this for a laptop screen.'],
  [1393,397,169,50,'Increase the height of this button to 56 px on mobile.']]},
 {id:'forma',title:'Forma pitch deck',tags:['Forma', 'Slides'],ageMinutes:47,kind:'Slides',render:deck,versions:['Studio outline','Warm palette','Updated cover'],notes:[[640,327,0,0,'Use this symbol again on the last slide.']]},
 {id:'orbit',system:systemRef('orbit','1.0.0'),title:'Orbit dashboard',tags:['Orbit', 'UI'],ageMinutes:300,kind:'Interfaces',render:dash,versions:['Green series','Coral series','Violet series'],notes:[]},
 {id:'terrain',title:'Terrain identity',tags:['Terrain', 'Brand'],ageMinutes:1440,kind:'Branding',render:brand,versions:['Sand palette','Sage palette','High contrast'],notes:[[703,184,0,0,'Check the minimum size for this wordmark.']]},
 {id:'campaign',system:systemRef('roam','1.0.0'),title:'Roam campaign',tags:['Roam', 'Brand', 'Social'],ageMinutes:4320,kind:'Branding',render:posters,versions:['Field notes','Series name','Final copy'],notes:[]}
]
// These controls belong to the sample dashboard. They never edit the project.
function wireOrbit(frame){
  const app=frame.querySelector('.dash')
  const section=app.querySelector('section')
  const heading=section.querySelector('h2')
  const overview=document.createElement('div')
  while(heading.parentElement.nextSibling)overview.append(heading.parentElement.nextSibling)
  section.append(overview)
  const alternate=document.createElement('div')
  alternate.className='orbitPage'
  section.append(alternate)
  const nav=Array.from(app.querySelectorAll('.dash>div>button'))
  const reports=[
    ['Net revenue','$84,320','+12.4%'],['Subscriptions','1,452','+4.7%'],['Average order','$62.10','+3.2%']
  ]
  const customers=[['Field Supply','Annual','Active'],['Waymark','Monthly','Active'],['Studio M','Monthly','Active']]
  const invoices=customers.map(([name],i)=>[name,'Invoice #010'+(9-i),'$'+(3200-600*i)])
  const products=[['Starter','Monthly','$29'],['Team','Monthly','$79'],['Business','Monthly','$249']]
  function show(n){
    nav.forEach((b,i)=>b.setAttribute('aria-pressed',String(n===i)))
    heading.textContent=nav[n].textContent
    overview.hidden=n!==0
    alternate.hidden=n===0
    section.querySelector('select').hidden=n!==0
    if(n===5){
      alternate.innerHTML='<label><input type="checkbox"> Send a weekly sales summary</label><label><input type="checkbox" checked> Show paid invoices</label>'
    }else if(n){
      const rows=[null,reports,customers,invoices,products][n]
      alternate.innerHTML=rows.map(([label,info,value])=>'<div class="line row"><b>'+label+'</b>'+info+'<strong>'+value+'</strong></div>').join('')
    }
  }
  nav.forEach((b,i)=>b.onclick=()=>show(i))
  show(0)
  section.querySelector('.allInvoices').onclick=()=>show(3)
  const select=section.querySelector('select')
  select.onchange=()=>{
    const [total,subs,order,dates]=[
      ['$84,320','1,452','$62.10',['Nov 01','Nov 15','Nov 30']],
      ['$20,140','1,385','$59.70',['Nov 24','Nov 27','Nov 30']],
      ['$247,600','1,521','$61.85',['Sep 02','Oct 16','Nov 30']]
    ][select.selectedIndex]
    section.querySelectorAll('.metrics h3').forEach((el,i)=>el.textContent=[total,subs,order][i])
    section.querySelectorAll('article small').forEach((el,i)=>el.textContent=dates[i])
    section.querySelector('article svg').style.transform=['','scaleX(-1)','scaleY(.7)'][select.selectedIndex]
  }
}
function wireSamples(root){
  for(const frame of root.querySelectorAll('.frame.html')){
    if(frame.querySelector('.roamSite'))wireRoam(frame)
    if(frame.querySelector('.dash'))wireOrbit(frame)
  }
}
