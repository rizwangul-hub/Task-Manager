import React, { useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import { dashboardService } from '../../services/dashboardService';
import { formatNumber } from '../../utils/dashboards';
import ItemRows from './ItemRows';

/** The items behind a number or a part of a chart. */
const ItemsModal = ({ dashboardId, selection, filters, version, onOpenTask, onClose }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let isCurrent = true;
    const { title: _title, ...where } = selection;
    dashboardService.getItems(dashboardId, { ...filters, ...where })
      .then((response) => { if (isCurrent) { setData(response.data); setError(''); } })
      .catch((loadError) => { if (isCurrent) setError(loadError.message || 'Could not load the items.'); });
    return () => { isCurrent = false; };
  }, [dashboardId, selection, filters, version]);

  return (
    <Modal isOpen onClose={onClose} title={selection.title} maxWidth="680px">
      {error && <p className="text-danger">{error}</p>}
      {!data && !error && <p className="widget-empty">Loading...</p>}
      {data && !data.items.length && <p className="widget-empty">No items here now.</p>}
      {data?.items.length > 0 && <ItemRows items={data.items} onOpen={onOpenTask} />}
      {data && data.total > data.items.length && <p className="widget-note">The first {data.items.length} of {formatNumber(data.total)} items.</p>}
    </Modal>
  );
};

export default ItemsModal;
