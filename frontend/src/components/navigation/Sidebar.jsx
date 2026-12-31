import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import BoardList from './BoardList';
import { WHATSAPP_TASKS } from '../../utils/features';
import {
  LayoutDashboard,
  CheckSquare,
  ContactRound,
  Calendar,
  Settings,
  ChevronsLeft,
  ChevronsRight,
  Inbox
} from 'lucide-react';

export const Sidebar = ({
  isCollapsed,
  isHidden,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile
}) => {
  const { canManageBoard, isAdmin } = useAuth();
  const { pathname } = useLocation();
  const forManagers = (...items) => (canManageBoard() ? items : []);

  // Less used pages are linked from Settings (MorePages)
  const navItems = [
    ...forManagers({ label: 'Dashboard', path: '/', icon: LayoutDashboard }),
    { label: 'My Work', path: '/my-work', icon: CheckSquare },
    ...(WHATSAPP_TASKS ? forManagers({ label: 'WhatsApp Inbox', path: '/whatsapp-inbox', icon: Inbox }) : []),
    ...(isAdmin ? [{ label: 'Contacts', path: '/contacts', icon: ContactRound }] : []),
    { label: 'Calendar', path: '/calendar', icon: Calendar },
    { label: 'Settings', path: '/settings', icon: Settings },
  ];

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {isMobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`app-sidebar ${isCollapsed ? 'collapsed' : ''} ${isHidden && !isMobileOpen ? 'sidebar-hidden' : ''} ${isMobileOpen ? 'mobile-open' : ''}`}
        aria-label="Sidebar Navigation"
      >
        <nav className="sidebar-nav">
          <div className="sidebar-heading">
            {!isCollapsed && <span>Workspace</span>}
            <button
              type="button"
              className="sidebar-collapse-btn desktop-only"
              onClick={onToggleCollapse}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {isCollapsed ? <ChevronsRight size={17} /> : <ChevronsLeft size={17} />}
            </button>
          </div>
          {!isCollapsed && <BoardList onNavigate={onCloseMobile} />}
          <ul className="nav-list">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.path} className="nav-item">
                  <NavLink
                    to={item.path}
                    end={item.path === '/'}
                    className={({ isActive }) => `nav-link ${isActive || (item.path === '/' && pathname.startsWith('/dashboards/')) ? 'active' : ''}`}
                    onClick={() => {
                      if (isMobileOpen && onCloseMobile) {
                        onCloseMobile();
                      }
                    }}
                    title={isCollapsed ? item.label : undefined}
                  >
                    <Icon size={18} className="nav-icon" />
                    {!isCollapsed && <span className="nav-label">{item.label}</span>}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>

      </aside>
    </>
  );
};

export default Sidebar;
