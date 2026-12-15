import { Link } from 'react-router-dom';

export function Brand({ to = '/' }: { to?: string }) {
  return <Link to={to} className="brand"><img src="/favicon.svg" width="38" height="38" alt="" />Stelia</Link>;
}
