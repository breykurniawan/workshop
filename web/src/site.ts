import site from './data/site.json'
export {site}
export const wa=(text='',interior=false)=>'https://wa.me/'+(interior?site.interior:site.phone)+(text?'?text='+encodeURIComponent(text):'')

const address=site.address+', '+site.locality+', '+site.region+' '+site.postal
const destination='Workshop Sakira, '+address
const map='https://www.google.com/maps/search/?'+new URLSearchParams({
 api:'1',query:destination,query_place_id:site.placeId
})
const directions='https://www.google.com/maps/dir/?'+new URLSearchParams({
 api:'1',destination,destination_place_id:site.placeId
})
const schedule=[
 {dayOfWeek:['Monday','Tuesday','Wednesday','Thursday','Friday'],opens:site.weekdayOpen,closes:site.weekdayClose},
 {dayOfWeek:['Saturday'],opens:site.satOpen,closes:site.satClose}
].map(entry=>({'@type':'OpeningHoursSpecification',...entry}))
const hours='Senin–Jumat '+site.weekdayOpen+'–'+site.weekdayClose+' · Sabtu '+site.satOpen+'–'+site.satClose+' WIB'
const postalAddress={'@type':'PostalAddress',streetAddress:site.address,addressLocality:site.locality,
 addressRegion:site.region,postalCode:site.postal,addressCountry:'ID'}
export const locationInfo={address,map,directions,schedule,hours,postalAddress}
