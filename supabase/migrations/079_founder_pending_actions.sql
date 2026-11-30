-- Solo-founder pending action kinds: approval-gated Calendar reschedules/cancellations
-- and GitHub write actions (open issue, comment on PR/issue, merge PR).
-- Idempotent and service-role-only (mirrors 023_pending_actions.sql + 060_workflow_capabilities.sql).

alter table public.dinghy_pending_actions
  drop constraint if exists dinghy_pending_actions_kind_check;

alter table public.dinghy_pending_actions
  add constraint dinghy_pending_actions_kind_check
  check (
    kind in (
      'gmail_send',
      'gmail_reply',
      'gcal_create_invite',
      'gcal_update_event',
      'gcal_cancel_event',
      'github_create_issue',
      'github_comment',
      'github_merge_pr',
      'computer_browse',
      'google_disconnect',
      'workflow_save'
    )
  );
