import { Link } from 'react-router-dom';
import { CircleHelp, LogOut, UserRound } from 'lucide-react';
import { Brand } from '../../public/Brand';

export function Navbar() {
  return <nav aria-label="Navigation principale" className="private-nav liquid">
    <div className="flex items-center py-3 px-4 sm:px-7 gap-3 sm:gap-6 max-w-7xl mx-auto font-semibold text-sm text-slate-700">
      <Brand to="/app" />
      <Link to="/app" className="hidden sm:inline">Consultations</Link>
      <Link to="/account" className="ml-auto flex items-center gap-2 p-2" aria-label="Mon compte"><UserRound size={19}/><span className="hidden md:inline">Mon compte</span></Link>
      <Link to="/aide" className="flex items-center gap-2 p-2" aria-label="Aide"><CircleHelp size={19}/><span className="hidden md:inline">Aide</span></Link>
      <Link to="/logout" className="flex items-center gap-2 p-2" aria-label="Se déconnecter"><LogOut size={18}/><span className="hidden lg:inline">Se déconnecter</span></Link>
    </div>
  </nav>;
}
