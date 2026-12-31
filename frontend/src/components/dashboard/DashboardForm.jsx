import React, { useState } from 'react';
import Button from '../ui/Button';
import Modal from '../ui/Modal';

/** Name, boards and who can see a dashboard. `dashboard` is given when one is changed. */
const DashboardForm = ({ dashboard, boards, onSave, onClose }) => {
  const [name, setName] = useState(dashboard?.name || '');
  const [chosen, setChosen] = useState(dashboard?.boards || []);
  const [isEvery, setIsEvery] = useState(!dashboard?.boards?.length);
  const [isShared, setIsShared] = useState(dashboard?.isShared || false);
  const [saving, setSaving] = useState(false);
  const canSave = name.trim() && (isEvery || chosen.length);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    if (!await onSave({ name: name.trim(), boards: isEvery ? [] : chosen, ...(dashboard?.isMain ? {} : { isShared }) })) setSaving(false);
  };

  return (
    <Modal isOpen onClose={onClose} title={dashboard ? 'Dashboard settings' : 'New dashboard'} maxWidth="520px">
      <form className="widget-form" onSubmit={save}>
        <label>Name
          <input className="input-field" autoFocus maxLength={40} placeholder="Such as: Properties" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <fieldset>
          <legend>Boards</legend>
          <label className="form-check"><input type="radio" name="boards" checked={isEvery} onChange={() => setIsEvery(true)} /> Every board, new ones too</label>
          <label className="form-check"><input type="radio" name="boards" checked={!isEvery} onChange={() => setIsEvery(false)} /> Only these boards</label>
          {!isEvery && (
            <div className="form-boards">
              {boards.map((board) => (
                <label className="form-check" key={board._id}>
                  <input type="checkbox" checked={chosen.includes(board._id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, board._id] : chosen.filter((id) => id !== board._id))} /> {board.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
        {!dashboard?.isMain && (dashboard?.isMine ?? true) && (
          <label className="form-check"><input type="checkbox" checked={isShared} onChange={(event) => setIsShared(event.target.checked)} /> Other Admins and Managers can see it</label>
        )}
        <footer><Button type="submit" isLoading={saving} disabled={!canSave}>{dashboard ? 'Save' : 'Make dashboard'}</Button></footer>
      </form>
    </Modal>
  );
};

export default DashboardForm;
