import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History } from 'lucide-react';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import LoadingState from '../ui/LoadingState';
import { boardService } from '../../services/boardService';

/** The latest runs, of every automation or of one. */
const AutomationHistory = ({ automationId = '' }) => {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let isCurrent = true;
    boardService.getAutomationRuns(automationId)
      .then((res) => { if (isCurrent) setRuns(res.data.runs); })
      .catch((loadError) => { if (isCurrent) setError(loadError.message || 'Could not load the history.'); });
    return () => { isCurrent = false; };
  }, [automationId]);

  if (error) return <ErrorState title="Could not load the history" message={error} />;
  if (!runs) return <LoadingState message="Loading the history..." />;
  if (!runs.length) return <EmptyState icon={History} title="Nothing has run yet" description="Every run shows here for two months." />;
  return (
    <ul className="automation-runs">
      {runs.map((run) => (
        <li key={run._id}>
          <i className={run.error ? 'is-wrong' : ''} aria-hidden="true" />
          <div>
            <strong>{run.name}</strong>
            <Link to={`/all-tasks?task=${run.task}`}>{run.title || 'Open the task'}</Link>
            {run.error && <small className="text-danger">{run.error}</small>}
          </div>
          <time dateTime={run.ranAt}>{new Date(run.ranAt).toLocaleString()}</time>
        </li>
      ))}
    </ul>
  );
};

export default AutomationHistory;
