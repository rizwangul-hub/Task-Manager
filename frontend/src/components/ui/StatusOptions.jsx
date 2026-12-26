import { useStatuses } from '../../utils/statusStore';

/** Options for a status <select>. A hidden status stays listed where it is already in use. */
const StatusOptions = ({ current }) => useStatuses()
  .filter((status) => !status.isHidden || status.key === current)
  .map((status) => <option key={status.key} value={status.key}>{status.label}</option>);

export default StatusOptions;
