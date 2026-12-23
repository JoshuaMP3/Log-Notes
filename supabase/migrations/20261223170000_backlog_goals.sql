-- Four more kinds of goal, all about clearing the backlog. "Finish the Series" keeps the series' name in details.
-- "One a Month" and "Finish the Series" have no target: the site counts the months, or the titles of the series in the log.
alter table public.goals drop constraint goals_goal_type_check,
  add constraint goals_goal_type_check check (goal_type in ('Finish Count','Backlog Cleanup','Challenge','Variety','Oldest First','One a Month','Finish the Series','Quick Wins'));
