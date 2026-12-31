import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import NotificationBell from './NotificationBell';
import { RunningTimerPill } from '../timer/TimerControls';
import {
  Menu,
  Search,
  User,
  Shield,
  X,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react';

export const TopNav = ({ onOpenMobileSidebar, apiStatus, isSidebarHidden, onToggleSidebar }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, role, logout } = useAuth();
  const { toast } = useToast();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const userMenuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target)) {
        setShowUserMenu(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const routeTitles = {
    '/': 'Dashboard',
    '/overview': 'System overview',
    '/my-work': 'My Work',
    '/all-tasks': 'All Tasks',
    '/projects': 'Projects',
    '/calendar': 'Calendar',
    '/reports': 'Reports & Analytics',
    '/notifications': 'Notifications',
    '/workload': 'Workload',
    '/trash': 'Trash',
    '/automations': 'Automations',
    '/contacts': 'Contacts',
    '/whatsapp-inbox': 'WhatsApp Inbox',
    '/settings': 'System Settings'
  };

  const currentTitle = routeTitles[location.pathname] || (location.pathname.startsWith('/dashboards/') ? 'Dashboard' : 'Workspace');

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      navigate(`/all-tasks?search=${encodeURIComponent(searchQuery.trim())}`);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      toast.info('You have been signed out.');
      navigate('/login');
    } catch {
      toast.error('Failed to sign out. Please try again.');
    }
  };

  const handleBackToPortal = () => {
    const PORTAL_URL = 'https://pixxtech.vercel.app';

    // If inside Central Portal iframe, notify parent portal and redirect the main window
    if (window.top && window.top !== window.self) {
      try {
        window.top.postMessage('PIXXTECH_RETURN', '*');
        window.top.location.href = PORTAL_URL;
      } catch (e) {
        window.location.href = PORTAL_URL;
      }
    } else {
      // If opened directly in a browser tab
      window.location.href = PORTAL_URL;
    }
  };

  return (
    <header className="app-header">
      <div className="header-left">
        <button
          type="button"
          className="mobile-menu-btn mobile-only"
          onClick={onOpenMobileSidebar}
          aria-label="Open mobile navigation menu"
        >
          <Menu size={20} />
        </button>

        <button
          type="button"
          className={`sidebar-toggle-navbar-btn desktop-only ${isSidebarHidden ? 'is-collapsed' : ''}`}
          onClick={onToggleSidebar}
          title={isSidebarHidden ? "Show Sidebar" : "Hide Sidebar"}
          aria-label={isSidebarHidden ? "Show Sidebar" : "Hide Sidebar"}
        >
          {isSidebarHidden ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>

        <img src="/app-icon-192.png" alt="" className="header-logo" />
        <div className="breadcrumb-trail">
          <span className="breadcrumb-root">Task Manager</span>
          <span className="breadcrumb-separator">/</span>
          <span className="breadcrumb-current">{currentTitle}</span>
        </div>
      </div>

      <div className="header-center">
        <div className="search-bar-container">
          <Search size={16} className="search-icon" />
          <input
            type="search"
            className="search-input"
            placeholder="Search for anything..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            aria-label="Search tasks"
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="header-right">
        {/* Backend Connectivity Status Indicator */}
        <div className="api-status-pill" title={`API Status: ${apiStatus?.status || 'connecting'}`}>
          <span className={`status-indicator-dot ${apiStatus?.status === 'healthy' ? 'healthy' : apiStatus?.status === 'degraded' ? 'degraded' : 'offline'}`} />
          <span className="api-status-text">
            {apiStatus?.status === 'healthy' ? 'API Online' : apiStatus?.status === 'degraded' ? 'API (DB Offline)' : 'API Offline'}
          </span>
        </div>

        {/* Notifications Dropdown */}
        <RunningTimerPill />
        <NotificationBell onOpen={() => setShowUserMenu(false)} />

        {/* Back to Central Portal Button */}
        <button
          type="button"
          onClick={handleBackToPortal}
          className="back-to-portal-btn"
          aria-label="Back to PixxTech Central Portal"
          title="Return to PixxTech Central Portal"
        >
          <span className="portal-arrow">←</span>
          <span>PixxTech Portal</span>
        </button>

        {/* User Profile Menu */}
        <div className="header-menu-container" ref={userMenuRef}>
          <button
            type="button"
            className={`user-avatar-btn ${showUserMenu ? 'active' : ''}`}
            onClick={() => {
              setShowUserMenu(!showUserMenu);
            }}
            aria-label="User Account Menu"
            aria-expanded={showUserMenu}
          >
            <div className="avatar-placeholder">
              <User size={16} />
            </div>
            <span className="user-name desktop-only">{user?.name || 'Account'} ({role || 'Member'})</span>
          </button>

          {showUserMenu && (
            <div className="header-dropdown-panel user-dropdown" role="menu">
              <div className="dropdown-user-header">
                <div className="dropdown-avatar-circle">
                  <User size={20} />
                </div>
                <div className="dropdown-user-details">
                  <span className="dropdown-user-name">{user?.name || 'User'} ({role || 'Member'})</span>
                  <span className="dropdown-user-email">{user?.email}</span>
                </div>
              </div>

              <div className="dropdown-divider" />

              <div className="dropdown-meta-box">
                <Shield size={14} className="meta-icon" />
                <span>{role || 'Member'}</span>
              </div>

              <div className="dropdown-divider" />

              <button
                type="button"
                className="dropdown-portal-action"
                onClick={handleBackToPortal}
              >
                <span style={{ fontSize: '14px', lineHeight: 1 }}>←</span>
                <span>PixxTech Central Portal</span>
              </button>

              <button
                type="button"
                className="dropdown-logout-action"
                onClick={handleLogout}
              >
                <LogOut size={16} />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

export default TopNav;
