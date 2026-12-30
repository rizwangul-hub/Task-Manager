import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import LoadingState from '../ui/LoadingState';
import { projectService } from '../../services/projectService';
import { userService } from '../../services/userService';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';

const LEVELS = [
  ['', 'Cannot see the board'],
  ['view', 'Can only look'],
  ['own', 'Can change their own tasks'],
  ['edit', 'Can change every task']
];
const idOf = (value) => value?._id || value;

/** Who sees a board and what they may do on it. */
const BoardAccessModal = ({ board, onClose, onSaved }) => {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const [people, setPeople] = useState(null);
  const [levels, setLevels] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    userService.invalidateCache();
    Promise.all([projectService.getProjectById(board._id), userService.getUsers({ status: 'active' })])
      .then(([{ data: { project } }, { data: { users } }]) => {
        const chosen = Object.fromEntries((project.members || []).map((member) => [idOf(member), 'own']));
        for (const { user, level } of project.access || []) if (chosen[idOf(user)]) chosen[idOf(user)] = level;
        setLevels(chosen);
        setPeople(users);
      })
      .catch((err) => setError(err.message || 'Could not load the people.'));
  }, [board._id]);

  const members = people?.filter(({ role }) => role === 'Member') || [];
  const managers = people?.filter(({ role }) => role !== 'Member') || [];

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await projectService.saveAccess(board._id, members.filter(({ _id }) => levels[_id]).map(({ _id }) => ({ user: _id, level: levels[_id] })));
      toast.success('Saved who can see this board.');
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.message || 'Could not save.');
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={`Who can see ${board.name}`} maxWidth="560px">
      <div className="board-access">
        {error && <p className="modal-form-error" role="alert">{error}</p>}
        {!people && !error && <LoadingState message="Loading people..." />}
        {people && (
          <>
            {members.length === 0 && (
              <p>
                Nobody with a Member login yet.{' '}
                {isAdmin ? <>Open <Link to="/contacts">Contacts</Link> and choose Login next to a person.</> : 'Ask an Admin to make logins in Contacts.'}
              </p>
            )}
            <ul>
              {members.map((person) => (
                <li key={person._id}>
                  <span className="board-access-name"><strong>{person.name}</strong><small>{person.email}</small></span>
                  <select aria-label={`What ${person.name} may do`} value={levels[person._id] || ''} onChange={(event) => setLevels((current) => ({ ...current, [person._id]: event.target.value }))}>
                    {LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </li>
              ))}
              {managers.map((person) => (
                <li key={person._id}>
                  <span className="board-access-name"><strong>{person.name}</strong><small>{person.email}</small></span>
                  <span className="board-access-fixed">{person.role}: sees everything</span>
                </li>
              ))}
            </ul>
            <p className="board-access-note">Whoever has a task on this board always sees that task, even without the board.</p>
            <div className="modal-actions-right">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button isLoading={saving} disabled={!members.length} onClick={save}>Save</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

export default BoardAccessModal;
