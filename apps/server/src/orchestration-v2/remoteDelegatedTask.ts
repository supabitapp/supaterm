export const REMOTE_DELEGATED_TASK_CONDITION = `origin = 'app_owned' AND child_thread_id IS NULL
  AND CASE WHEN json_valid(payload_json) THEN
    (json_type(payload_json, '$.remoteChild') = 'object' OR json_type(payload_json, '$.remoteLaunch') = 'object')
    AND json_type(payload_json, '$.remoteLaunch.abandoned') IS NOT 'true'
  ELSE 0 END`;

export const OPEN_REMOTE_DELEGATED_TASK = `CASE WHEN json_type(payload_json, '$.remoteChild') = 'object'
  THEN (
    json_type(payload_json, '$.result') = 'null'
    OR (
      json_extract(payload_json, '$.status') IN ('cancelled', 'interrupted')
      AND json_type(payload_json, '$.remoteChild.stoppedThere') IS NOT 'true'
    )
    OR json_type(payload_json, '$.remoteChild.stoppedThere') = 'false'
    OR json_type(payload_json, '$.remoteChild.doneOwed') = 'text'
  )
  ELSE 1 END`;
