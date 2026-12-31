import React from 'react';
import { Link } from 'react-router-dom';
import { Activity, BarChart3, Bell, FolderKanban, Trash2, Users, Zap } from 'lucide-react';

const PAGES = [
  { label: 'Projects', path: '/projects', icon: FolderKanban },
  { label: 'Automations', path: '/automations', icon: Zap },
  { label: 'Workload', path: '/workload', icon: Users },
  { label: 'System overview', path: '/overview', icon: Activity },
  { label: 'Reports', path: '/reports', icon: BarChart3 },
  { label: 'Notifications', path: '/notifications', icon: Bell },
  { label: 'Trash', path: '/trash', icon: Trash2 }
];

/** Pages that are not in the side menu. Only Admins and Managers get this Settings page. */
const MorePages = () => (
  <nav className="more-pages" aria-label="More pages">
    <span>More pages</span>
    {PAGES.map(({ label, path, icon: Icon }) => (
      <Link key={path} to={path}><Icon size={16} /> {label}</Link>
    ))}
  </nav>
);

export default MorePages;
