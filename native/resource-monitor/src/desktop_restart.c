#include <libproc.h>
#include <mach/mach.h>
#include <signal.h>
#include <string.h>
#include <unistd.h>

static int read_process(pid_t pid, struct proc_bsdinfo *info) {
    return pid > 1 && proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, info, sizeof(*info)) == sizeof(*info)
        && info->pbi_uid == geteuid();
}

int supaterm_suspended_desktop(const char *macos_dir, int restart) {
    struct proc_bsdinfo server, desktop;
    pid_t backend = getppid();
    if (!read_process(backend, &server)) return 0;
    pid_t parent = server.pbi_ppid;
    if (!read_process(parent, &desktop) || !(desktop.pbi_flags & PROC_FLAG_PA_SUSP)) return 0;

    char server_path[PROC_PIDPATHINFO_MAXSIZE], desktop_path[PROC_PIDPATHINFO_MAXSIZE];
    if (proc_pidpath(backend, server_path, sizeof(server_path)) <= 0 ||
        proc_pidpath(parent, desktop_path, sizeof(desktop_path)) <= 0 ||
        strcmp(server_path, desktop_path) != 0 || access(desktop_path, X_OK) != 0) return 0;
    char *name = strrchr(desktop_path, '/');
    if (!name) return 0;
    *name = '\0';
    if (strcmp(desktop_path, macos_dir) != 0) return 0;
    if (!restart) return 1;

    mach_port_t task;
    if (task_name_for_pid(mach_task_self(), parent, &task) != KERN_SUCCESS) return 0;
    audit_token_t token;
    mach_msg_type_number_t count = TASK_AUDIT_TOKEN_COUNT;
    kern_return_t result = task_info(task, TASK_AUDIT_TOKEN, (task_info_t)&token, &count);
    mach_task_basic_info_data_t info;
    if (result == KERN_SUCCESS) {
        count = MACH_TASK_BASIC_INFO_COUNT;
        result = task_info(task, MACH_TASK_BASIC_INFO, (task_info_t)&info, &count);
    }
    mach_port_deallocate(mach_task_self(), task);
    if (result != KERN_SUCCESS || info.suspend_count == 0 ||
        !read_process(backend, &server) || (pid_t)server.pbi_ppid != parent ||
        !read_process(parent, &desktop) || !(desktop.pbi_flags & PROC_FLAG_PA_SUSP)) return 0;
    return proc_signal_with_audittoken(&token, SIGKILL) == 0;
}
