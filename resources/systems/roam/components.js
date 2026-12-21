// Native elements keep keyboard, pointer and focus behavior in the host page.
const Roam = (() => {
  const arrow = new URL('arrow-up-right.svg',document.currentScript.src).href
  function button({label='Explore trips',compact=false}={}){
    const el=document.createElement('button')
    el.type='button'
    el.className='roam-button'+(compact?' is-compact':'')
    el.textContent=label
    const icon=document.createElement('img')
    icon.src=arrow
    icon.alt=''
    icon.draggable=false
    el.append(icon)
    return el
  }
  function search({placeholder='Search destinations'}={}){
    const input=document.createElement('input')
    input.type='search'
    input.className='roam-search'
    input.placeholder=placeholder
    input.setAttribute('aria-label',placeholder)
    return input
  }
  return {button,search}
})()
