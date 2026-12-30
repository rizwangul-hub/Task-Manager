import React from 'react';
import { NavLink } from 'react-router-dom';
import { Bell, Calendar, CheckSquare, LayoutGrid, Settings } from 'lucide-react';
import { useNotifications } from '../../hooks/useNotifications';

const LINKS = [
  { label: 'My Work', path: '/my-work', icon: CheckSquare },
  { label: 'Calendar', path: '/calendar', icon: Calendar },
  { label: 'Alerts', path: '/notifications', icon: Bell },
  { label: 'Settings', path: '/settings', icon: Settings }
];

// Bottom bar on phones. "Boards" opens the side menu, where the board list is
const MobileTabBar = ({ isMenuOpen, onOpenMenu }) => {
  const { unreadCount } = useNotifications();
  return (
    <nav className="mobile-tab-bar" aria-label="Main pages">
      <button type="button" aria-expanded={isMenuOpen} onClick={onOpenMenu}><LayoutGrid size={21} /><span>Boards</span></button>
      {LINKS.map(({ label, path, icon: Icon }) => (
        <NavLink key={path} to={path}>
          <Icon size={21} />
          <span>{label}</span>
          {path === '/notifications' && unreadCount > 0 && <b aria-label={`${unreadCount} unread`}>{unreadCount > 99 ? '99+' : unreadCount}</b>}
        </NavLink>
      ))}
    </nav>
  );
};

export default MobileTabBar;
