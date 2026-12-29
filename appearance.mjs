import {calendarSky} from './lib/schedule.mjs'

export const themeKey='masterapp.appearance.v1'
export const modes={system:'Как на устройстве',light:'Светлая',dark:'Тёмная',auto:'По времени суток'}
export function themeMode(local,stored){
 for(const value of [local,stored])if(typeof value==='string'&&Object.hasOwn(modes,value))return value
 return 'system'
}
export function palette(mode,phase,dark){
 if(mode==='auto')return ['morning','day'].includes(phase)?'light':'dark'
 if(mode==='light'||mode==='dark')return mode
 return dark?'dark':'light'
}

// Apply to the document, never remount a form when the OS or clock changes.
function appearance(){
 const root=document.documentElement
 const color=document.querySelector('meta[name="theme-color"]')
 const system=matchMedia('(prefers-color-scheme: dark)')
 let local,settings={},timer
 try{local=localStorage.getItem(themeKey)}catch{}
 function refresh(){
  const now=Date.now()
  clearTimeout(timer)
  if(!document.hidden)timer=setTimeout(refresh,60000-now%60000)
  const mode=themeMode(local,settings.theme)
  const phase=calendarSky(settings,now)
  const theme=palette(mode,phase,system.matches)
  if(root.dataset.theme!==theme){
   root.dataset.theme=theme
   color.content=getComputedStyle(root).getPropertyValue('--bg').trim()
  }
  if(root.dataset.phase!==phase)root.dataset.phase=phase
  const select=document.querySelector('#appearance-mode')
  if(select&&select.value!==mode)select.value=mode
  return mode
 }
 system.addEventListener('change',refresh)
 window.addEventListener('storage',e=>{
  if(e.key===themeKey||e.key===null){local=e.newValue;refresh()}
 })
 window.addEventListener('pageshow',refresh)
 document.addEventListener('visibilitychange',refresh)
 refresh()
 return {
  sync(next){settings=next||{};return refresh()},
  set(mode){
   local=themeMode(mode)
   refresh()
   try{localStorage.setItem(themeKey,local);return true}catch{return false}
  },
  get mode(){return themeMode(local,settings.theme)}
 }
}
export const themes=typeof document==='undefined'?null:appearance()
