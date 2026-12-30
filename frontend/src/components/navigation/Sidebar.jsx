import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import BoardList from './BoardList';
import {
  LayoutDashboard,
  CheckSquare,
  FolderKanban,
  ContactRound,
  Calendar,
  BarChart3,
  Bell,
  Settings,
  Trash2,
  ChevronsLeft,
  ChevronsRight,
  Inbox,
  Users,
  Zap
} from 'lucide-react';

export const Sidebar = ({
  isCollapsed,
  isHidden,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile
}) => {
  const { canManageBoard, isAdmin } = useAuth();
  const forManagers = (...items) => (canManageBoard() ? items : []);

  const navItems = [
    ...forManagers({ label: 'Dashboard', path: '/', icon: LayoutDashboard }),
    { label: 'My Work', path: '/my-work', icon: CheckSquare },
    ...forManagers(
      { label: 'WhatsApp Inbox', path: '/whatsapp-inbox', icon: Inbox },
      { label: 'Workload', path: '/workload', icon: Users },
      { label: 'Automations', path: '/automations', icon: Zap }
    ),
    { label: 'Projects', path: '/projects', icon: FolderKanban },
    ...(isAdmin ? [{ label: 'Contacts', path: '/contacts', icon: ContactRound }] : []),
    { label: 'Calendar', path: '/calendar', icon: Calendar },
    ...forManagers({ label: 'Reports', path: '/reports', icon: BarChart3 }),
    { label: 'Notifications', path: '/notifications', icon: Bell },
    ...forManagers({ label: 'Trash', path: '/trash', icon: Trash2 }),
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
          <ul className="nav-list">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.path} className="nav-item">
                  <NavLink
                    to={item.path}
                    end={item.path === '/'}
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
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
          {!isCollapsed && <BoardList onNavigate={onCloseMobile} />}
        </nav>

      </aside>
    </>
  );
};

export default Sidebar;
