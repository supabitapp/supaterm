# New thread widgets

A new thread shows widgets under the composer: your pull requests and issues,
what your environments are doing, and how much of your limits and budget is
used. You can add widgets for the threads that need you, are working, or just
finished. You arrange them yourself. They show on web and desktop whenever you
start a new thread, and make way for the conversation once you send the first
message.

## Widgets

A new thread starts with **My pull requests**, **Assigned issues**,
**Environments**, **Usage limits**, and **Spend**. Add the others under
**Customize widgets**.

| Widget                | Shows                                                                                               | A row opens         |
| --------------------- | --------------------------------------------------------------------------------------------------- | ------------------- |
| **Needs you**         | Threads waiting on an approval or an answer, and threads whose last run failed until you open them. | The thread          |
| **Working now**       | Threads with an agent at work.                                                                      | The thread          |
| **Recently finished** | Threads whose latest run ended, newest first, until you mark them Done.                             | The thread          |
| **Pull requests**     | Open pull requests linked to your threads, with the state of their checks.                          | The thread          |
| **Review requests**   | Open pull requests in your projects that wait on your review.                                       | The pull request    |
| **My pull requests**  | Open pull requests you opened in your projects, with the state of their checks.                     | The pull request    |
| **Assigned issues**   | Open issues assigned to you.                                                                        | The issue           |
| **Environments**      | Each environment's connection, CPU, memory, free disk, and number of agents at work.                | Connection settings |
| **Usage limits**      | How much of each provider's subscription limit is left, and when it resets.                         | Usage               |
| **Spend**             | Estimated cost and tokens for today and the last seven days.                                        | Usage               |

The four thread widgets cover all your environments and leave out snoozed, Done,
and archived threads, so a thread shows in one of the first three at most. If
the sidebar hides offline environments, the widgets hide their threads too.

The other widgets read the same sources as their pages:

- **Review requests**, **My pull requests**, and **Assigned issues** read your
  Git host and issue tracker, as the Pull requests and Issues pages do. See
  [Source control](source-control.md). Projects you hide on the Issues page stay
  hidden here.
- **Usage limits** and **Spend** follow [Usage](usage.md). Spend stays empty
  until you allow agent usage there, and so do the limits of providers that
  report them only from that data. A connection without access to diagnostics
  and usage cannot show Spend.
- **Environments** counts every thread whose agent is running on that
  environment, snoozed ones included.

Widgets refresh on their own while a new thread is open and you are using
Supaterm.

## Customize the widgets

Select **Customize widgets** to arrange them:

- Drag a widget by its heading onto another to take its place.
- Choose a size with the **S**, **M**, **T**, **L**, and **W** buttons at the
  bottom of the widget, or drag its bottom corner. A size is a number of cells
  in a four-column grid; a narrow window shows two columns or one.
- Remove a widget with **×**. **Add widget** puts it back.
- **Reset** restores the default widgets.

From the keyboard, focus a widget's heading. The arrow keys move it, **[** and
**]** make it smaller or larger, and **Delete** removes it. **Esc** leaves
Customize.

Remove every widget to get the composer on its own again. **Add widgets** under
it brings them back.

Changes are saved as you make them. The layout is saved on this device, so each
browser and each desktop app keeps its own. **Restore device defaults** in
Settings resets it too.
