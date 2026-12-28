import { Link } from 'react-router-dom';

const NotFound = () => (
  <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
    <h2 className="text-title-xl font-bold text-black dark:text-white">404</h2>
    <p className="text-body">This page does not exist or you do not have access to it.</p>
    <Link to="/" className="btn-primary">Go to home</Link>
  </div>
);

export default NotFound;
