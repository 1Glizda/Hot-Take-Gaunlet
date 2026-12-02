/**
 * Native 64-bit Windows Win32 Launcher for Bracketeering LAN (150-Player Offline Party Game)
 * - Launches bundled portable `runtime\node.exe server\index.mjs --pin 2580 --no-mdns`
 * - Uses Win32 Job Object (KILL_ON_JOB_CLOSE) so closing the window guarantees clean shutdown
 * - Parses live Room Code, Port, and Join URL from server stdout
 * - Provides 1-click buttons for Big Screen, Tutorial, Host Admin, Test Phone, Copy URL, Firewall, Restart
 */
#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <shellapi.h>
#include <commctrl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define ID_BTN_BIGSCREEN  1001
#define ID_BTN_TUTORIAL   1002
#define ID_BTN_HOST       1003
#define ID_BTN_PHONE      1004
#define ID_BTN_COPY       1005
#define ID_BTN_FIREWALL   1006
#define ID_BTN_RESTART    1007
#define ID_EDIT_URL       1008
#define ID_EDIT_LOG       1009

#define WM_APP_LOG        (WM_APP + 1)
#define WM_APP_STATE      (WM_APP + 2)

/* Theme palette matching Bracketeering synthwave aesthetic */
#define COL_BG_DARK       RGB(11, 5, 29)
#define COL_BG_HEADER     RGB(25, 12, 61)
#define COL_BG_LOG        RGB(7, 3, 20)
#define COL_TEXT_WHITE    RGB(255, 255, 255)
#define COL_TEXT_MUTED    RGB(185, 178, 222)
#define COL_TEXT_CYAN     RGB(0, 240, 255)
#define COL_TEXT_GOLD     RGB(255, 235, 0)
#define COL_TEXT_MINT     RGB(60, 255, 160)
#define COL_BTN_PINK      RGB(223, 42, 133)
#define COL_BTN_GOLD      RGB(212, 152, 0)
#define COL_BTN_CYAN      RGB(0, 148, 198)
#define COL_BTN_GREEN     RGB(22, 138, 92)
#define COL_BTN_VIOLET    RGB(48, 30, 98)

static HWND   g_hwnd = NULL;
static HWND   g_lblStatus = NULL;
static HWND   g_lblRoom = NULL;
static HWND   g_lblPin = NULL;
static HWND   g_editUrl = NULL;
static HWND   g_editLog = NULL;

static HFONT  g_fontTitle = NULL;
static HFONT  g_fontBold = NULL;
static HFONT  g_fontUi = NULL;
static HFONT  g_fontMono = NULL;

static HBRUSH g_brBg = NULL;
static HBRUSH g_brHeader = NULL;
static HBRUSH g_brLog = NULL;

static WCHAR  g_appDir[MAX_PATH] = {0};
static WCHAR  g_nodePath[MAX_PATH] = {0};
static WCHAR  g_serverScript[MAX_PATH] = {0};

static HANDLE g_job = NULL;
static HANDLE g_proc = NULL;
static HANDLE g_readPipe = NULL;
static HANDLE g_readerThread = NULL;

static CRITICAL_SECTION g_cs;
static int    g_port = 3000;
static BOOL   g_isLive = FALSE;
static WCHAR  g_roomCode[16] = L"----";
static WCHAR  g_pin[16] = L"2580";
static WCHAR  g_joinUrl[512] = L"Starting local server...";

typedef struct {
    int id;
    COLORREF bg;
    COLORREF fg;
} BtnStyle;

static const BtnStyle g_btnStyles[] = {
    { ID_BTN_BIGSCREEN, COL_BTN_PINK,   COL_TEXT_WHITE },
    { ID_BTN_TUTORIAL,  COL_BTN_GOLD,   RGB(20, 8, 0)  },
    { ID_BTN_HOST,      COL_BTN_CYAN,   COL_TEXT_WHITE },
    { ID_BTN_PHONE,     COL_BTN_VIOLET, COL_TEXT_WHITE },
    { ID_BTN_COPY,      COL_BTN_VIOLET, COL_TEXT_CYAN  },
    { ID_BTN_FIREWALL,  COL_BTN_GREEN,  COL_TEXT_WHITE },
    { ID_BTN_RESTART,   COL_BTN_VIOLET, COL_TEXT_WHITE },
};

static const BtnStyle* FindBtnStyle(int id) {
    for (size_t i = 0; i < sizeof(g_btnStyles) / sizeof(g_btnStyles[0]); i++) {
        if (g_btnStyles[i].id == id) return &g_btnStyles[i];
    }
    return NULL;
}

static void AppendLogLine(const WCHAR* text) {
    if (!g_editLog || !text) return;
    int len = GetWindowTextLengthW(g_editLog);
    if (len > 48000) {
        SendMessageW(g_editLog, EM_SETSEL, 0, 16000);
        SendMessageW(g_editLog, EM_REPLACESEL, FALSE, (LPARAM)L"");
        len = GetWindowTextLengthW(g_editLog);
    }
    SendMessageW(g_editLog, EM_SETSEL, (WPARAM)len, (LPARAM)len);
    SendMessageW(g_editLog, EM_REPLACESEL, FALSE, (LPARAM)text);
    SendMessageW(g_editLog, EM_SCROLLCARET, 0, 0);
}

static void PostLogUtf8(const char* utf8) {
    if (!g_hwnd || !utf8 || !utf8[0]) return;
    int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8, -1, NULL, 0);
    if (wlen <= 0) return;
    WCHAR* buf = (WCHAR*)HeapAlloc(GetProcessHeap(), 0, (size_t)wlen * sizeof(WCHAR));
    if (!buf) return;
    MultiByteToWideChar(CP_UTF8, 0, utf8, -1, buf, wlen);
    PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)buf);
}

static void TrimTrailing(char* s) {
    size_t n = strlen(s);
    while (n > 0 && (s[n - 1] == '\r' || s[n - 1] == '\n' || s[n - 1] == ' ' || s[n - 1] == '\t')) {
        s[--n] = '\0';
    }
}

static void ParseServerLine(const char* rawLine) {
    char line[1024];
    strncpy(line, rawLine, sizeof(line) - 1);
    line[sizeof(line) - 1] = '\0';
    TrimTrailing(line);

    BOOL changed = FALSE;
    EnterCriticalSection(&g_cs);

    const char* p = strstr(line, "Big Screen : http://localhost:");
    if (p) {
        int parsedPort = atoi(p + strlen("Big Screen : http://localhost:"));
        if (parsedPort > 0 && parsedPort <= 65535) {
            g_port = parsedPort;
            g_isLive = TRUE;
            changed = TRUE;
        }
    }

    p = strstr(line, "Room Code  : ");
    if (p) {
        const char* val = p + strlen("Room Code  : ");
        if (val[0]) {
            MultiByteToWideChar(CP_UTF8, 0, val, -1, g_roomCode, 15);
            g_roomCode[15] = L'\0';
            g_isLive = TRUE;
            changed = TRUE;
        }
    }

    p = strstr(line, "Mobile Join: ");
    if (p) {
        const char* val = p + strlen("Mobile Join: ");
        if (val[0]) {
            MultiByteToWideChar(CP_UTF8, 0, val, -1, g_joinUrl, 511);
            g_joinUrl[511] = L'\0';
            changed = TRUE;
        }
    }

    p = strstr(line, "Public URL : ");
    if (p) {
        const char* val = p + strlen("Public URL : ");
        if (val[0]) {
            MultiByteToWideChar(CP_UTF8, 0, val, -1, g_joinUrl, 511);
            g_joinUrl[511] = L'\0';
            changed = TRUE;
        }
    }

    LeaveCriticalSection(&g_cs);

    if (changed && g_hwnd) {
        PostMessageW(g_hwnd, WM_APP_STATE, 0, 0);
    }
}

static DWORD WINAPI PipeReaderThread(LPVOID param) {
    HANDLE hPipe = (HANDLE)param;
    char buf[1024];
    char lineBuf[1024];
    size_t lineLen = 0;
    DWORD bytesRead = 0;

    while (ReadFile(hPipe, buf, sizeof(buf) - 1, &bytesRead, NULL) && bytesRead > 0) {
        buf[bytesRead] = '\0';

        /* Convert \n to \r\n for Win32 multiline Edit control */
        char crlf[2100];
        size_t o = 0;
        for (DWORD i = 0; i < bytesRead && o < sizeof(crlf) - 3; i++) {
            char c = buf[i];
            if (c == '\n') {
                crlf[o++] = '\r';
                crlf[o++] = '\n';
                lineBuf[lineLen] = '\0';
                ParseServerLine(lineBuf);
                lineLen = 0;
            } else if (c != '\r') {
                crlf[o++] = c;
                if (lineLen < sizeof(lineBuf) - 2) {
                    lineBuf[lineLen++] = c;
                }
            }
        }
        crlf[o] = '\0';
        PostLogUtf8(crlf);
    }

    EnterCriticalSection(&g_cs);
    g_isLive = FALSE;
    LeaveCriticalSection(&g_cs);
    if (g_hwnd) PostMessageW(g_hwnd, WM_APP_STATE, 0, 0);
    PostLogUtf8("\r\n[Launcher] Server process exited.\r\n");
    return 0;
}

static void StopServer(void) {
    if (g_job) {
        CloseHandle(g_job);
        g_job = NULL;
    }
    if (g_proc) {
        TerminateProcess(g_proc, 0);
        WaitForSingleObject(g_proc, 1500);
        CloseHandle(g_proc);
        g_proc = NULL;
    }
    if (g_readPipe) {
        CloseHandle(g_readPipe);
        g_readPipe = NULL;
    }
    if (g_readerThread) {
        WaitForSingleObject(g_readerThread, 1000);
        CloseHandle(g_readerThread);
        g_readerThread = NULL;
    }
}

static void StartServer(void) {
    StopServer();

    EnterCriticalSection(&g_cs);
    g_isLive = FALSE;
    wcscpy(g_roomCode, L"----");
    wcscpy(g_joinUrl, L"Starting local server...");
    LeaveCriticalSection(&g_cs);
    if (g_hwnd) PostMessageW(g_hwnd, WM_APP_STATE, 0, 0);

    if (GetFileAttributesW(g_serverScript) == INVALID_FILE_ATTRIBUTES) {
        PostLogUtf8("[Launcher] ERROR: server\\index.mjs not found next to Bracketeering LAN.exe.\r\n");
        return;
    }

    WCHAR nodeExe[MAX_PATH];
    if (GetFileAttributesW(g_nodePath) != INVALID_FILE_ATTRIBUTES) {
        wcscpy(nodeExe, g_nodePath);
    } else {
        wcscpy(nodeExe, L"node.exe");
    }

    SECURITY_ATTRIBUTES sa;
    ZeroMemory(&sa, sizeof(sa));
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE hRead = NULL, hWrite = NULL;
    if (!CreatePipe(&hRead, &hWrite, &sa, 0)) {
        PostLogUtf8("[Launcher] ERROR: Failed to create stdout pipe.\r\n");
        return;
    }
    SetHandleInformation(hRead, HANDLE_FLAG_INHERIT, 0);

    /* Create Job Object so child node.exe is always terminated when launcher closes */
    g_job = CreateJobObjectW(NULL, NULL);
    if (g_job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli;
        ZeroMemory(&jeli, sizeof(jeli));
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(g_job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
    }

    STARTUPINFOW si;
    ZeroMemory(&si, sizeof(si));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdOutput = hWrite;
    si.hStdError = hWrite;
    si.hStdInput = NULL;

    PROCESS_INFORMATION pi;
    ZeroMemory(&pi, sizeof(pi));

    WCHAR cmdLine[1024];
    swprintf(cmdLine, 1024, L"\"%ls\" \"%ls\" --port 3000 --pin 2580 --no-mdns", nodeExe, g_serverScript);

    PostLogUtf8("[Launcher] Starting Bracketeering LAN server...\r\n");
    BOOL ok = CreateProcessW(
        NULL,
        cmdLine,
        NULL,
        NULL,
        TRUE,
        CREATE_NO_WINDOW | CREATE_SUSPENDED,
        NULL,
        g_appDir,
        &si,
        &pi
    );

    CloseHandle(hWrite);

    if (!ok) {
        CloseHandle(hRead);
        PostLogUtf8("[Launcher] ERROR: Could not launch runtime\\node.exe. Ensure the full Bracketeering-Windows folder was extracted.\r\n");
        return;
    }

    if (g_job) {
        AssignProcessToJobObject(g_job, pi.hProcess);
    }
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);

    g_proc = pi.hProcess;
    g_readPipe = hRead;
    g_readerThread = CreateThread(NULL, 0, PipeReaderThread, hRead, 0, NULL);
}

static void OpenBrowserUrl(const WCHAR* url) {
    ShellExecuteW(g_hwnd, L"open", url, NULL, NULL, SW_SHOWNORMAL);
}

static void CopyTextToClipboard(const WCHAR* text) {
    if (!OpenClipboard(g_hwnd)) return;
    EmptyClipboard();
    size_t bytes = (wcslen(text) + 1) * sizeof(WCHAR);
    HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (hMem) {
        void* dst = GlobalLock(hMem);
        if (dst) {
            memcpy(dst, text, bytes);
            GlobalUnlock(hMem);
            SetClipboardData(CF_UNICODETEXT, hMem);
        }
    }
    CloseClipboard();
}

static void AllowWindowsFirewall(void) {
    WCHAR nodeExe[MAX_PATH];
    if (GetFileAttributesW(g_nodePath) != INVALID_FILE_ATTRIBUTES) {
        wcscpy(nodeExe, g_nodePath);
    } else {
        wcscpy(nodeExe, L"node.exe");
    }
    WCHAR params[1024];
    swprintf(
        params,
        1024,
        L"advfirewall firewall add rule name=\"Bracketeering LAN\" dir=in action=allow program=\"%ls\" enable=yes profile=any",
        nodeExe
    );
    HINSTANCE res = ShellExecuteW(g_hwnd, L"runas", L"netsh", params, NULL, SW_HIDE);
    if ((INT_PTR)res > 32) {
        PostLogUtf8("[Launcher] Windows Firewall rule requested for Bracketeering LAN (allow Private & Public networks).\r\n");
    } else {
        PostLogUtf8("[Launcher] Firewall rule prompt was cancelled.\r\n");
    }
}

static void RefreshHeaderControls(void) {
    WCHAR roomBuf[64], pinBuf[64], urlBuf[512];
    BOOL live;
    int port;

    EnterCriticalSection(&g_cs);
    live = g_isLive;
    port = g_port;
    swprintf(roomBuf, 64, L"ROOM  %ls", g_roomCode);
    swprintf(pinBuf, 64, L"PIN  %ls  |  PORT %d", g_pin, port);
    wcscpy(urlBuf, g_joinUrl);
    LeaveCriticalSection(&g_cs);

    SetWindowTextW(g_lblStatus, live ? L"●  SERVER LIVE (OFFLINE LAN)" : L"●  STARTING SERVER...");
    SetWindowTextW(g_lblRoom, roomBuf);
    SetWindowTextW(g_lblPin, pinBuf);
    SetWindowTextW(g_editUrl, urlBuf);
    InvalidateRect(g_hwnd, NULL, TRUE);
}

static void DrawOwnerButton(const DRAWITEMSTRUCT* dis) {
    const BtnStyle* st = FindBtnStyle(dis->CtlID);
    COLORREF bg = st ? st->bg : COL_BTN_VIOLET;
    COLORREF fg = st ? st->fg : COL_TEXT_WHITE;

    if (dis->itemState & ODS_SELECTED) {
        bg = RGB(
            GetRValue(bg) * 80 / 100,
            GetGValue(bg) * 80 / 100,
            GetBValue(bg) * 80 / 100
        );
    }

    HBRUSH br = CreateSolidBrush(bg);
    HPEN pen = CreatePen(PS_SOLID, 1, RGB(255, 255, 255));
    HGDIOBJ oldBr = SelectObject(dis->hDC, br);
    HGDIOBJ oldPen = SelectObject(dis->hDC, pen);

    RoundRect(dis->hDC, dis->rcItem.left, dis->rcItem.top, dis->rcItem.right, dis->rcItem.bottom, 10, 10);

    SelectObject(dis->hDC, oldPen);
    SelectObject(dis->hDC, oldBr);
    DeleteObject(pen);
    DeleteObject(br);

    WCHAR text[128] = {0};
    GetWindowTextW(dis->hwndItem, text, 127);

    SetBkMode(dis->hDC, TRANSPARENT);
    SetTextColor(dis->hDC, fg);
    HGDIOBJ oldFont = SelectObject(dis->hDC, g_fontBold);
    RECT rc = dis->rcItem;
    DrawTextW(dis->hDC, text, -1, &rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    SelectObject(dis->hDC, oldFont);
}

static void LayoutWindow(int w, int h) {
    const int pad = 20;
    const int contentW = w - pad * 2;

    MoveWindow(g_lblStatus, pad, 16, 300, 24, TRUE);
    MoveWindow(g_lblRoom, 330, 14, 210, 28, TRUE);
    MoveWindow(g_lblPin, 550, 18, contentW - 530, 24, TRUE);

    /* Join URL row */
    int urlW = contentW - 150;
    if (urlW < 240) urlW = 240;
    MoveWindow(g_editUrl, pad, 62, urlW, 34, TRUE);
    MoveWindow(GetDlgItem(g_hwnd, ID_BTN_COPY), pad + urlW + 10, 62, 140, 34, TRUE);

    /* Primary action buttons row 1 */
    int btnGap = 12;
    int col3W = (contentW - btnGap * 2) / 3;
    MoveWindow(GetDlgItem(g_hwnd, ID_BTN_BIGSCREEN), pad, 114, col3W, 46, TRUE);
    MoveWindow(GetDlgItem(g_hwnd, ID_BTN_TUTORIAL),  pad + col3W + btnGap, 114, col3W, 46, TRUE);
    MoveWindow(GetDlgItem(g_hwnd, ID_BTN_HOST),      pad + (col3W + btnGap) * 2, 114, col3W, 46, TRUE);

    /* Secondary utility buttons row 2 */
    MoveWindow(GetDlgItem(g_hwnd, ID_BTN_PHONE),     pad, 172, col3W, 38, TRUE);
    MoveWindow(GetDlgItem(g_hwnd, ID_BTN_FIREWALL),  pad + col3W + btnGap, 172, col3W, 38, TRUE);
    MoveWindow(GetDlgItem(g_hwnd, ID_BTN_RESTART),   pad + (col3W + btnGap) * 2, 172, col3W, 38, TRUE);

    /* Server log console */
    int logTop = 228;
    int logH = h - logTop - pad;
    if (logH < 120) logH = 120;
    MoveWindow(g_editLog, pad, logTop, contentW, logH, TRUE);
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CREATE: {
            g_hwnd = hwnd;

            g_fontTitle = CreateFontW(-20, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE,
                DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
            g_fontBold = CreateFontW(-15, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE,
                DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
            g_fontUi = CreateFontW(-15, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
                DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
            g_fontMono = CreateFontW(-14, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
                DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                FIXED_PITCH | FF_MODERN, L"Consolas");

            g_lblStatus = CreateWindowW(L"STATIC", L"●  STARTING SERVER...",
                WS_CHILD | WS_VISIBLE, 20, 16, 300, 24, hwnd, NULL, NULL, NULL);
            SendMessageW(g_lblStatus, WM_SETFONT, (WPARAM)g_fontBold, TRUE);

            g_lblRoom = CreateWindowW(L"STATIC", L"ROOM  ----",
                WS_CHILD | WS_VISIBLE, 330, 14, 210, 28, hwnd, NULL, NULL, NULL);
            SendMessageW(g_lblRoom, WM_SETFONT, (WPARAM)g_fontTitle, TRUE);

            g_lblPin = CreateWindowW(L"STATIC", L"PIN  2580  |  PORT 3000",
                WS_CHILD | WS_VISIBLE | SS_RIGHT, 550, 18, 300, 24, hwnd, NULL, NULL, NULL);
            SendMessageW(g_lblPin, WM_SETFONT, (WPARAM)g_fontBold, TRUE);

            g_editUrl = CreateWindowExW(WS_EX_CLIENTEDGE, L"EDIT", L"Starting local server...",
                WS_CHILD | WS_VISIBLE | ES_READONLY | ES_AUTOHSCROLL,
                20, 62, 680, 34, hwnd, (HMENU)ID_EDIT_URL, NULL, NULL);
            SendMessageW(g_editUrl, WM_SETFONT, (WPARAM)g_fontMono, TRUE);

            CreateWindowW(L"BUTTON", L"Copy Join URL",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                710, 62, 140, 34, hwnd, (HMENU)ID_BTN_COPY, NULL, NULL);

            CreateWindowW(L"BUTTON", L"Open Big Screen (TV)",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                20, 114, 260, 46, hwnd, (HMENU)ID_BTN_BIGSCREEN, NULL, NULL);

            CreateWindowW(L"BUTTON", L"Open Tutorial",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                292, 114, 260, 46, hwnd, (HMENU)ID_BTN_TUTORIAL, NULL, NULL);

            CreateWindowW(L"BUTTON", L"Open Host Admin",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                564, 114, 260, 46, hwnd, (HMENU)ID_BTN_HOST, NULL, NULL);

            CreateWindowW(L"BUTTON", L"Test Phone Page",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                20, 172, 260, 38, hwnd, (HMENU)ID_BTN_PHONE, NULL, NULL);

            CreateWindowW(L"BUTTON", L"Allow Firewall (LAN)",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                292, 172, 260, 38, hwnd, (HMENU)ID_BTN_FIREWALL, NULL, NULL);

            CreateWindowW(L"BUTTON", L"Restart Server",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                564, 172, 260, 38, hwnd, (HMENU)ID_BTN_RESTART, NULL, NULL);

            g_editLog = CreateWindowExW(WS_EX_CLIENTEDGE, L"EDIT", L"",
                WS_CHILD | WS_VISIBLE | WS_VSCROLL | ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL,
                20, 228, 840, 300, hwnd, (HMENU)ID_EDIT_LOG, NULL, NULL);
            SendMessageW(g_editLog, WM_SETFONT, (WPARAM)g_fontMono, TRUE);

            StartServer();
            return 0;
        }

        case WM_SIZE:
            LayoutWindow(LOWORD(lParam), HIWORD(lParam));
            return 0;

        case WM_GETMINMAXINFO: {
            MINMAXINFO* mmi = (MINMAXINFO*)lParam;
            mmi->ptMinTrackSize.x = 760;
            mmi->ptMinTrackSize.y = 480;
            return 0;
        }

        case WM_ERASEBKGND: {
            HDC hdc = (HDC)wParam;
            RECT rc;
            GetClientRect(hwnd, &rc);
            FillRect(hdc, &rc, g_brBg);

            RECT hdr = { 0, 0, rc.right, 52 };
            FillRect(hdc, &hdr, g_brHeader);

            HPEN pen = CreatePen(PS_SOLID, 1, COL_TEXT_CYAN);
            HGDIOBJ old = SelectObject(hdc, pen);
            MoveToEx(hdc, 0, 52, NULL);
            LineTo(hdc, rc.right, 52);
            SelectObject(hdc, old);
            DeleteObject(pen);
            return 1;
        }

        case WM_CTLCOLORSTATIC: {
            HDC hdc = (HDC)wParam;
            HWND ctl = (HWND)lParam;
            if (ctl == g_lblStatus || ctl == g_lblRoom || ctl == g_lblPin) {
                SetBkColor(hdc, COL_BG_HEADER);
                if (ctl == g_lblStatus) {
                    EnterCriticalSection(&g_cs);
                    BOOL live = g_isLive;
                    LeaveCriticalSection(&g_cs);
                    SetTextColor(hdc, live ? COL_TEXT_MINT : COL_TEXT_GOLD);
                } else if (ctl == g_lblRoom) {
                    SetTextColor(hdc, COL_TEXT_GOLD);
                } else {
                    SetTextColor(hdc, COL_TEXT_CYAN);
                }
                return (LRESULT)g_brHeader;
            }
            if (ctl == g_editUrl || ctl == g_editLog) {
                SetBkColor(hdc, COL_BG_LOG);
                SetTextColor(hdc, ctl == g_editUrl ? COL_TEXT_CYAN : RGB(205, 240, 224));
                return (LRESULT)g_brLog;
            }
            SetBkColor(hdc, COL_BG_DARK);
            SetTextColor(hdc, COL_TEXT_WHITE);
            return (LRESULT)g_brBg;
        }

        case WM_DRAWITEM:
            DrawOwnerButton((const DRAWITEMSTRUCT*)lParam);
            return TRUE;

        case WM_APP_LOG: {
            WCHAR* text = (WCHAR*)lParam;
            AppendLogLine(text);
            HeapFree(GetProcessHeap(), 0, text);
            return 0;
        }

        case WM_APP_STATE:
            RefreshHeaderControls();
            return 0;

        case WM_COMMAND: {
            int id = LOWORD(wParam);
            WCHAR url[512];
            int port;
            WCHAR room[16];
            WCHAR pin[16];

            EnterCriticalSection(&g_cs);
            port = g_port;
            wcscpy(room, g_roomCode);
            wcscpy(pin, g_pin);
            wcscpy(url, g_joinUrl);
            LeaveCriticalSection(&g_cs);

            if (id == ID_BTN_BIGSCREEN) {
                swprintf(url, 512, L"http://localhost:%d/screen", port);
                OpenBrowserUrl(url);
            } else if (id == ID_BTN_TUTORIAL) {
                swprintf(url, 512, L"http://localhost:%d/tutorial/", port);
                OpenBrowserUrl(url);
            } else if (id == ID_BTN_HOST) {
                swprintf(url, 512, L"http://localhost:%d/host?pin=%ls", port, pin);
                OpenBrowserUrl(url);
            } else if (id == ID_BTN_PHONE) {
                swprintf(url, 512, L"http://localhost:%d/?room=%ls", port, room);
                OpenBrowserUrl(url);
            } else if (id == ID_BTN_COPY) {
                CopyTextToClipboard(url);
                PostLogUtf8("[Launcher] Join URL copied to clipboard.\r\n");
            } else if (id == ID_BTN_FIREWALL) {
                AllowWindowsFirewall();
            } else if (id == ID_BTN_RESTART) {
                PostLogUtf8("\r\n[Launcher] Restarting server...\r\n");
                StartServer();
            }
            return 0;
        }

        case WM_DESTROY:
            StopServer();
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE hPrev, PWSTR cmdLine, int nShow) {
    (void)hPrev;
    (void)cmdLine;

    InitializeCriticalSection(&g_cs);

    GetModuleFileNameW(NULL, g_appDir, MAX_PATH);
    WCHAR* slash = wcsrchr(g_appDir, L'\\');
    if (slash) *slash = L'\0';

    swprintf(g_nodePath, MAX_PATH, L"%ls\\runtime\\node.exe", g_appDir);
    swprintf(g_serverScript, MAX_PATH, L"%ls\\server\\index.mjs", g_appDir);

    INITCOMMONCONTROLSEX icc = { sizeof(icc), ICC_STANDARD_CLASSES };
    InitCommonControlsEx(&icc);

    g_brBg = CreateSolidBrush(COL_BG_DARK);
    g_brHeader = CreateSolidBrush(COL_BG_HEADER);
    g_brLog = CreateSolidBrush(COL_BG_LOG);

    WNDCLASSEXW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(1));
    wc.hIconSm = LoadIconW(hInst, MAKEINTRESOURCEW(1));
    wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
    wc.hbrBackground = g_brBg;
    wc.lpszClassName = L"BracketeeringLANWindow";
    RegisterClassExW(&wc);

    HWND hwnd = CreateWindowExW(
        0,
        L"BracketeeringLANWindow",
        L"Bracketeering LAN — 150-Player Control Panel",
        WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT, CW_USEDEFAULT, 920, 580,
        NULL, NULL, hInst, NULL
    );

    ShowWindow(hwnd, nShow);
    UpdateWindow(hwnd);

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    DeleteObject(g_brBg);
    DeleteObject(g_brHeader);
    DeleteObject(g_brLog);
    if (g_fontTitle) DeleteObject(g_fontTitle);
    if (g_fontBold) DeleteObject(g_fontBold);
    if (g_fontUi) DeleteObject(g_fontUi);
    if (g_fontMono) DeleteObject(g_fontMono);
    DeleteCriticalSection(&g_cs);
    return (int)msg.wParam;
}
