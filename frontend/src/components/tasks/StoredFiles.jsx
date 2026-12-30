import React, { useState } from 'react';
import { FileText } from 'lucide-react';
import { useToast } from '../../hooks/useToast';
import { openStoredFile } from '../../services/fileService';

/** Files of imported updates. One that has not been brought over yet shows its name only. */
export const StoredFiles = ({ files }) => {
  const { toast } = useToast();
  const [opening, setOpening] = useState(null);

  const open = async (file) => {
    setOpening(file.id);
    try {
      await openStoredFile(file);
    } catch (error) {
      toast.error(error.message || 'Could not open the file.');
    }
    setOpening(null);
  };

  return (
    <ul className="stored-files">
      {files.map((file) => (
        <li key={file.id}>
          {file.isHere
            ? <button type="button" disabled={opening === file.id} onClick={() => open(file)}><FileText size={14} /> <span>{file.name}</span></button>
            : <span title="This file has not been brought over yet"><FileText size={14} /> <span>{file.name}</span></span>}
        </li>
      ))}
    </ul>
  );
};

export default StoredFiles;
