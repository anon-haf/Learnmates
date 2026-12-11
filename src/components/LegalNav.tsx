import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ShieldCheck, ScrollText, Copyright as CopyrightIcon } from 'lucide-react';

const items = [
  { to: '/privacy', label: 'Privacy Policy', icon: ShieldCheck },
  { to: '/terms', label: 'Terms of Service', icon: ScrollText },
  { to: '/copyright', label: 'Copyright', icon: CopyrightIcon },
];

const LegalNav: React.FC = () => {
  const { pathname } = useLocation();

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
      <nav className="mx-auto flex w-fit flex-wrap items-center justify-center gap-1 rounded-full border border-gray-200 bg-white p-1.5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        {items.map(({ to, label, icon: Icon }) => {
          const active = pathname === to;
          return (
            <Link
              key={to}
              to={to}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
};

export default LegalNav;
