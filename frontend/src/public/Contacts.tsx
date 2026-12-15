import { Phone, ExternalLink } from 'lucide-react';

export function Contacts() {
  const phone = import.meta.env.VITE_PUBLIC_PHONE?.trim();
  const linkedIn = import.meta.env.VITE_PUBLIC_LINKEDIN?.trim();
  return <>
    {phone && /^\+?[0-9 ()-]{8,24}$/.test(phone) && <a className="contact" href={'tel:'+phone.replace(/[^+0-9]/g, '')}><Phone size={16}/>{phone}</a>}
    {linkedIn && /^https:\/\/(?:(?:www|fr)\.)?linkedin\.com\/in\/[\w%-]+\/?$/.test(linkedIn) &&
      <a className="contact" href={linkedIn} target="_blank" rel="noopener noreferrer">LinkedIn <ExternalLink size={15}/></a>}
  </>;
}
