import React, { useState } from 'react';
import { Paperclip, Plus } from 'lucide-react';
import { taskService } from '../../services/taskService';
import { useToast } from '../../hooks/useToast';

/** The files of a task: open them, or add one straight from the board. */
const FilesCell = ({ task, disabled, onOpen, onAdded }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const files = task.attachments || [];

  const upload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const { data } = await taskService.uploadAttachment(task._id, file);
      onAdded(task, data.attachment);
    } catch (err) {
      toast.error(err.message || 'Could not upload the file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="files-cell">
      {files.length > 0 && (
        <button type="button" title={files.map((file) => file.fileName).join('\n')} onClick={onOpen}>
          <Paperclip size={14} /> <span>{files.length === 1 ? files[0].fileName || '1 file' : `${files.length} files`}</span>
        </button>
      )}
      {!disabled && (
        <label className={busy ? 'is-busy' : ''} title="Add a file">
          {busy ? '…' : <Plus size={14} />}
          <input type="file" aria-label={`Add a file to ${task.title}`} disabled={busy} onChange={upload} />
        </label>
      )}
    </span>
  );
};

export default FilesCell;
