#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <shellapi.h>
#include <commctrl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#define DEFAULT_PORT      3001
#define TUTORIAL_PORT     3020

#define IDC_BTN_SCREEN    1001
#define IDC_BTN_HOST      1002
#define IDC_BTN_PHONE     1003
#define IDC_BTN_TUTORIAL  1004
#define IDC_BTN_MODE      1005
#define IDC_BTN_COPY      1006
#define IDC_BTN_RESTART   1007
#define IDC_LOG_EDIT      1010

#define WM_APP_LOG        (WM_APP + 1)
#define WM_APP_STATE      (WM_APP + 2)
#define WM_APP_EXITED     (WM_APP + 3)

typedef struct {
    int id;
    COLORREF bg;
    COLORREF bgHover;
    COLORREF fg;
} BtnStyle;

static const BtnStyle BTN_STYLES[] = {
    { IDC_BTN_SCREEN,   RGB(243,  41,  56), RGB(255,  72,  86), RGB(255, 255, 255) }, // K.O. Crimson
    { IDC_BTN_HOST,     RGB(255, 210,  63), RGB(255, 224, 102), RGB( 11,  18,  32) }, // Sunburst Gold
    { IDC_BTN_PHONE,    RGB( 34,  50,  78), RGB( 48,  68, 104), RGB(255, 255, 255) }, // Dojo Card
    { IDC_BTN_TUTORIAL, RGB( 34, 166, 179), RGB( 54, 194, 208), RGB( 11,  18,  32) }, // Cyan Teal
    { IDC_BTN_MODE,     RGB( 26, 107, 115), RGB( 38, 134, 144), RGB(255, 255, 255) }, // LAN / Internet
    { IDC_BTN_COPY,     RGB( 34,  50,  78), RGB( 48,  68, 104), RGB(143, 248, 255) }, // Copy URL
    { IDC_BTN_RESTART,  RGB( 34,  50,  78), RGB( 48,  68, 104), RGB(255, 255, 255) }, // Restart
};

static HWND g_hwnd = NULL;
static HWND g_logEdit = NULL;
static HWND g_btnScreen = NULL;
static HWND g_btnHost = NULL;
static HWND g_btnPhone = NULL;
static HWND g_btnTutorial = NULL;
static HWND g_btnMode = NULL;
static HWND g_btnCopy = NULL;
static HWND g_btnRestart = NULL;

static HFONT g_fontTitle = NULL;
static HFONT g_fontRoom = NULL;
static HFONT g_fontUi = NULL;
static HFONT g_fontBold = NULL;
static HFONT g_fontMono = NULL;

static HBRUSH g_brNight = NULL;
static HBRUSH g_brLog = NULL;

static HANDLE g_job = NULL;
static HANDLE g_serverProc = NULL;
static HANDLE g_serverPipeRead = NULL;
static HANDLE g_readerThread = NULL;
static HANDLE g_tutorialProc = NULL;

static WCHAR g_appDir[MAX_PATH] = L"";
static WCHAR g_roomCode[32] = L"----";
static WCHAR g_joinUrl[512] = L"Starting Tee K.O. LAN server...";
static WCHAR g_statusText[64] = L"STARTING...";
static COLORREF g_statusColor = RGB(255, 210, 63);
static BOOL g_onlineMode = FALSE;
static BOOL g_serverReady = FALSE;
static BOOL g_isQuitting = FALSE;

static void enableDarkTitleBar(HWND hwnd) {
    HMODULE dwm = LoadLibraryW(L"dwmapi.dll");
    if (!dwm) return;
    typedef HRESULT(WINAPI *PfnDwmSetWindowAttribute)(HWND, DWORD, LPCVOID, DWORD);
    PfnDwmSetWindowAttribute fn = (PfnDwmSetWindowAttribute)(void *)GetProcAddress(dwm, "DwmSetWindowAttribute");
    if (fn) {
        BOOL dark = TRUE;
        fn(hwnd, 20, &dark, sizeof(dark)); // DWMWA_USE_IMMERSIVE_DARK_MODE (Win10 2004+ / Win11)
        fn(hwnd, 19, &dark, sizeof(dark)); // Fallback older Win10
    }
    FreeLibrary(dwm);
}

static BOOL fileExistsW(const WCHAR *path) {
    DWORD attr = GetFileAttributesW(path);
    return (attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY));
}

static void resolveAppDir(void) {
    WCHAR exePath[MAX_PATH];
    GetModuleFileNameW(NULL, exePath, MAX_PATH);
    WCHAR *slash = wcsrchr(exePath, L'\\');
    if (slash) *slash = L'\0';
    wcscpy(g_appDir, exePath);
}

static BOOL resolveNodeExe(WCHAR *outBuf, size_t cap) {
    WCHAR cand[MAX_PATH];
    _snwprintf(cand, MAX_PATH, L"%s\\runtime\\node.exe", g_appDir);
    if (fileExistsW(cand)) {
        wcsncpy(outBuf, cand, cap - 1);
        outBuf[cap - 1] = L'\0';
        return TRUE;
    }
    const WCHAR *sysCands[] = {
        L"C:\\Program Files\\nodejs\\node.exe",
        L"C:\\Program Files (x86)\\nodejs\\node.exe",
    };
    for (int i = 0; i < 2; i++) {
        if (fileExistsW(sysCands[i])) {
            wcsncpy(outBuf, sysCands[i], cap - 1);
            outBuf[cap - 1] = L'\0';
            return TRUE;
        }
    }
    DWORD n = SearchPathW(NULL, L"node.exe", NULL, (DWORD)cap, outBuf, NULL);
    return n > 0 && n < cap;
}

static void appendLogW(const WCHAR *text) {
    if (!g_logEdit || !text) return;
    int len = GetWindowTextLengthW(g_logEdit);
    if (len > 48000) {
        SendMessageW(g_logEdit, EM_SETSEL, 0, 24000);
        SendMessageW(g_logEdit, EM_REPLACESEL, FALSE, (LPARAM)L"");
        len = GetWindowTextLengthW(g_logEdit);
    }
    SendMessageW(g_logEdit, EM_SETSEL, (WPARAM)len, (LPARAM)len);
    SendMessageW(g_logEdit, EM_REPLACESEL, FALSE, (LPARAM)text);
    SendMessageW(g_logEdit, EM_SCROLLCARET, 0, 0);
}

static void postUtf8Log(const char *utf8) {
    if (!g_hwnd || !utf8 || !*utf8) return;
    int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8, -1, NULL, 0);
    if (wlen <= 0) return;
    // Normalize \n to \r\n for Win32 multiline Edit control
    WCHAR *tmp = (WCHAR *)malloc((size_t)wlen * sizeof(WCHAR));
    if (!tmp) return;
    MultiByteToWideChar(CP_UTF8, 0, utf8, -1, tmp, wlen);

    size_t extra = 0;
    for (int i = 0; tmp[i]; i++) {
        if (tmp[i] == L'\n' && (i == 0 || tmp[i - 1] != L'\r')) extra++;
    }
    WCHAR *norm = (WCHAR *)malloc(((size_t)wlen + extra + 1) * sizeof(WCHAR));
    if (!norm) {
        free(tmp);
        return;
    }
    size_t j = 0;
    for (int i = 0; tmp[i]; i++) {
        if (tmp[i] == L'\n' && (i == 0 || tmp[i - 1] != L'\r')) norm[j++] = L'\r';
        norm[j++] = tmp[i];
    }
    norm[j] = L'\0';
    free(tmp);
    PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)norm);
}

static void parseServerLine(const char *line) {
    while (*line == ' ' || *line == '\t') line++;
    if (strncmp(line, "Room Code", 9) == 0) {
        const char *colon = strchr(line, ':');
        if (colon) {
            colon++;
            while (*colon == ' ' || *colon == '\t') colon++;
            char code[16] = {0};
            int k = 0;
            while (*colon && *colon != '\r' && *colon != '\n' && *colon != ' ' && k < 12) {
                code[k++] = *colon++;
            }
            if (k >= 3) {
                MultiByteToWideChar(CP_UTF8, 0, code, -1, g_roomCode, 32);
                g_serverReady = TRUE;
                wcscpy(g_statusText, g_onlineMode ? L"TUNNEL..." : L"LIVE (LAN)");
                g_statusColor = RGB(184, 255, 97);
                PostMessageW(g_hwnd, WM_APP_STATE, 0, 0);
            }
        }
    } else if (strncmp(line, "Mobile Play:", 12) == 0) {
        const char *u = line + 12;
        while (*u == ' ' || *u == '\t') u++;
        char url[512] = {0};
        int k = 0;
        while (*u && *u != '\r' && *u != '\n' && k < 500) url[k++] = *u++;
        if (k > 6) {
            MultiByteToWideChar(CP_UTF8, 0, url, -1, g_joinUrl, 512);
            PostMessageW(g_hwnd, WM_APP_STATE, 0, 0);
        }
    } else if (strncmp(line, "Public Play:", 12) == 0) {
        const char *u = line + 12;
        while (*u == ' ' || *u == '\t') u++;
        char url[512] = {0};
        int k = 0;
        while (*u && *u != '\r' && *u != '\n' && k < 500) url[k++] = *u++;
        if (k > 8) {
            MultiByteToWideChar(CP_UTF8, 0, url, -1, g_joinUrl, 512);
            wcscpy(g_statusText, L"LIVE (INTERNET)");
            g_statusColor = RGB(143, 248, 255);
            PostMessageW(g_hwnd, WM_APP_STATE, 0, 0);
        }
    } else {
        const char *cf = strstr(line, "https://");
        if (cf && strstr(cf, ".trycloudflare.com")) {
            char base[256] = {0};
            int k = 0;
            while (*cf && *cf != ' ' && *cf != '\r' && *cf != '\n' && *cf != '|' && k < 240) {
                base[k++] = *cf++;
            }
            if (k > 12) {
                WCHAR wbase[256];
                MultiByteToWideChar(CP_UTF8, 0, base, -1, wbase, 256);
                _snwprintf(g_joinUrl, 512, L"%s/play?room=%s", wbase, g_roomCode);
                wcscpy(g_statusText, L"LIVE (INTERNET)");
                g_statusColor = RGB(143, 248, 255);
                PostMessageW(g_hwnd, WM_APP_STATE, 0, 0);
            }
        }
    }
}

static DWORD WINAPI pipeReaderThread(LPVOID param) {
    HANDLE hRead = (HANDLE)param;
    char buf[2048];
    char lineBuf[2048];
    size_t lineLen = 0;
    DWORD bytesRead = 0;

    while (ReadFile(hRead, buf, sizeof(buf) - 1, &bytesRead, NULL) && bytesRead > 0) {
        buf[bytesRead] = '\0';
        postUtf8Log(buf);
        for (DWORD i = 0; i < bytesRead; i++) {
            char c = buf[i];
            if (c == '\n') {
                lineBuf[lineLen] = '\0';
                parseServerLine(lineBuf);
                lineLen = 0;
            } else if (c != '\r' && lineLen < sizeof(lineBuf) - 2) {
                lineBuf[lineLen++] = c;
            }
        }
    }
    CloseHandle(hRead);
    if (!g_isQuitting && g_hwnd) {
        PostMessageW(g_hwnd, WM_APP_EXITED, 0, 0);
    }
    return 0;
}

static void stopServer(void) {
    if (g_serverProc) {
        TerminateProcess(g_serverProc, 0);
        WaitForSingleObject(g_serverProc, 2000);
        CloseHandle(g_serverProc);
        g_serverProc = NULL;
    }
    if (g_readerThread) {
        WaitForSingleObject(g_readerThread, 1000);
        CloseHandle(g_readerThread);
        g_readerThread = NULL;
    }
    g_serverPipeRead = NULL;
}

static void startServer(void) {
    stopServer();
    g_serverReady = FALSE;
    wcscpy(g_roomCode, L"----");
    wcscpy(g_statusText, g_onlineMode ? L"STARTING TUNNEL..." : L"STARTING...");
    g_statusColor = RGB(255, 210, 63);
    wcscpy(g_joinUrl, g_onlineMode ? L"Starting Cloudflare Quick Tunnel..." : L"Starting Tee K.O. LAN server...");
    InvalidateRect(g_hwnd, NULL, TRUE);

    WCHAR nodeExe[MAX_PATH];
    if (!resolveNodeExe(nodeExe, MAX_PATH)) {
        wcscpy(g_statusText, L"NODE.EXE MISSING");
        g_statusColor = RGB(243, 41, 56);
        appendLogW(L"[ERROR] Could not locate runtime\\node.exe or system Node.js.\r\n"
                   L"Install Node.js 20+ or keep the runtime\\ folder next to Tee K.O. LAN.exe.\r\n");
        InvalidateRect(g_hwnd, NULL, TRUE);
        return;
    }

    WCHAR scriptPath[MAX_PATH];
    _snwprintf(scriptPath, MAX_PATH, L"%s\\server\\index.mjs", g_appDir);
    if (!fileExistsW(scriptPath)) {
        wcscpy(g_statusText, L"MISSING FILES");
        g_statusColor = RGB(243, 41, 56);
        appendLogW(L"[ERROR] Missing server\\index.mjs next to Tee K.O. LAN.exe!\r\n");
        InvalidateRect(g_hwnd, NULL, TRUE);
        return;
    }

    SECURITY_ATTRIBUTES sa = { sizeof(sa), NULL, TRUE };
    HANDLE hRead = NULL, hWrite = NULL;
    if (!CreatePipe(&hRead, &hWrite, &sa, 0)) {
        appendLogW(L"[ERROR] Failed to create output pipe.\r\n");
        return;
    }
    SetHandleInformation(hRead, HANDLE_FLAG_INHERIT, 0);

    WCHAR cmdLine[1024];
    _snwprintf(cmdLine, 1024, L"\"%s\" \"%s\" --port %d%s",
               nodeExe, scriptPath, DEFAULT_PORT, g_onlineMode ? L" --online" : L"");

    STARTUPINFOW si;
    ZeroMemory(&si, sizeof(si));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.hStdOutput = hWrite;
    si.hStdError = hWrite;
    si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    si.wShowWindow = SW_HIDE;

    PROCESS_INFORMATION pi;
    ZeroMemory(&pi, sizeof(pi));

    WCHAR startMsg[1200];
    _snwprintf(startMsg, 1200, L"[Launcher] Starting: %s\r\n", cmdLine);
    appendLogW(startMsg);

    BOOL ok = CreateProcessW(
        NULL, cmdLine, NULL, NULL, TRUE,
        CREATE_NO_WINDOW, NULL, g_appDir, &si, &pi
    );
    CloseHandle(hWrite);

    if (!ok) {
        CloseHandle(hRead);
        wcscpy(g_statusText, L"LAUNCH FAILED");
        g_statusColor = RGB(243, 41, 56);
        appendLogW(L"[ERROR] CreateProcessW failed to launch node.exe.\r\n");
        InvalidateRect(g_hwnd, NULL, TRUE);
        return;
    }

    if (g_job) AssignProcessToJobObject(g_job, pi.hProcess);
    CloseHandle(pi.hThread);
    g_serverProc = pi.hProcess;
    g_serverPipeRead = hRead;
    g_readerThread = CreateThread(NULL, 0, pipeReaderThread, hRead, 0, NULL);
}

static void openTutorial(void) {
    WCHAR u[128];
    _snwprintf(u, 128, L"http://127.0.0.1:%d/tutorial/", DEFAULT_PORT);
    ShellExecuteW(NULL, L"open", u, NULL, NULL, SW_SHOWNORMAL);
}

static void copyToClipboard(const WCHAR *text) {
    if (!text || !*text) return;
    if (!OpenClipboard(g_hwnd)) return;
    EmptyClipboard();
    size_t bytes = (wcslen(text) + 1) * sizeof(WCHAR);
    HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (hMem) {
        memcpy(GlobalLock(hMem), text, bytes);
        GlobalUnlock(hMem);
        SetClipboardData(CF_UNICODETEXT, hMem);
    }
    CloseClipboard();
}

static const BtnStyle *findBtnStyle(int id) {
    for (size_t i = 0; i < sizeof(BTN_STYLES) / sizeof(BTN_STYLES[0]); i++) {
        if (BTN_STYLES[i].id == id) return &BTN_STYLES[i];
    }
    return &BTN_STYLES[2];
}

static void drawOwnerButton(LPDRAWITEMSTRUCT dis) {
    const BtnStyle *st = findBtnStyle((int)dis->CtlID);
    COLORREF bg = st->bg;
    if (dis->CtlID == IDC_BTN_MODE && g_onlineMode) {
        bg = RGB(31, 138, 86); // Green for Internet Mode
    }
    if (dis->itemState & ODS_SELECTED) {
        bg = RGB(
            GetRValue(bg) > 25 ? GetRValue(bg) - 25 : 0,
            GetGValue(bg) > 25 ? GetGValue(bg) - 25 : 0,
            GetBValue(bg) > 25 ? GetBValue(bg) - 25 : 0
        );
    }

    HDC hdc = dis->hDC;
    RECT rc = dis->rcItem;
    HBRUSH fill = CreateSolidBrush(bg);
    HPEN pen = CreatePen(PS_SOLID, 2, RGB(11, 18, 32));
    HGDIOBJ oldBr = SelectObject(hdc, fill);
    HGDIOBJ oldPen = SelectObject(hdc, pen);
    RoundRect(hdc, rc.left, rc.top, rc.right, rc.bottom, 12, 12);
    SelectObject(hdc, oldBr);
    SelectObject(hdc, oldPen);
    DeleteObject(fill);
    DeleteObject(pen);

    WCHAR title[128] = L"";
    GetWindowTextW(dis->hwndItem, title, 128);
    SetBkMode(hdc, TRANSPARENT);
    SetTextColor(hdc, st->fg);
    HGDIOBJ oldFont = SelectObject(hdc, g_fontBold);
    DrawTextW(hdc, title, -1, &rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    SelectObject(hdc, oldFont);
}

static void layoutControls(HWND hwnd) {
    RECT rc;
    GetClientRect(hwnd, &rc);
    int w = rc.right - rc.left;
    int h = rc.bottom - rc.top;

    // Row 1: Primary Game Launch Buttons (y = 112)
    int pad = 22;
    int gap = 10;
    int btnH = 44;
    int usable = w - pad * 2;
    int bw1 = (usable - gap * 3) / 4;
    MoveWindow(g_btnScreen,   pad + (bw1 + gap) * 0, 112, bw1, btnH, TRUE);
    MoveWindow(g_btnHost,     pad + (bw1 + gap) * 1, 112, bw1, btnH, TRUE);
    MoveWindow(g_btnTutorial, pad + (bw1 + gap) * 2, 112, bw1, btnH, TRUE);
    MoveWindow(g_btnPhone,    pad + (bw1 + gap) * 3, 112, bw1, btnH, TRUE);

    // Row 2: Utility Controls (y = 166)
    int bw2 = (usable - gap * 2) / 3;
    MoveWindow(g_btnMode,    pad + (bw2 + gap) * 0, 166, bw2, 36, TRUE);
    MoveWindow(g_btnCopy,    pad + (bw2 + gap) * 1, 166, bw2, 36, TRUE);
    MoveWindow(g_btnRestart, pad + (bw2 + gap) * 2, 166, bw2, 36, TRUE);

    // Log Console Box
    int logTop = 224;
    int logH = h - logTop - 18;
    if (logH < 120) logH = 120;
    MoveWindow(g_logEdit, pad, logTop, usable, logH, TRUE);
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CREATE: {
            g_hwnd = hwnd;
            enableDarkTitleBar(hwnd);

            g_brNight = CreateSolidBrush(RGB(11, 18, 32));
            g_brLog   = CreateSolidBrush(RGB(8, 13, 24));

            g_fontTitle = CreateFontW(26, 0, 0, 0, FW_EXTRABOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_fontRoom  = CreateFontW(22, 0, 0, 0, FW_EXTRABOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_fontBold  = CreateFontW(15, 0, 0, 0, FW_BOLD,      FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_fontUi    = CreateFontW(14, 0, 0, 0, FW_SEMIBOLD,  FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_fontMono  = CreateFontW(15, 0, 0, 0, FW_NORMAL,    FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Consolas");

            DWORD bs = WS_CHILD | WS_VISIBLE | BS_OWNERDRAW;
            g_btnScreen   = CreateWindowW(L"BUTTON", L"OPEN BIG SCREEN (TV)", bs, 0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_SCREEN, NULL, NULL);
            g_btnHost     = CreateWindowW(L"BUTTON", L"OPEN HOST PANEL",      bs, 0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_HOST, NULL, NULL);
            g_btnTutorial = CreateWindowW(L"BUTTON", L"OPEN 1080p TUTORIAL",  bs, 0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_TUTORIAL, NULL, NULL);
            g_btnPhone    = CreateWindowW(L"BUTTON", L"TEST MOBILE PHONE",    bs, 0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_PHONE, NULL, NULL);

            g_btnMode     = CreateWindowW(L"BUTTON", L"MODE: OFFLINE LAN",    bs, 0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_MODE, NULL, NULL);
            g_btnCopy     = CreateWindowW(L"BUTTON", L"COPY JOIN URL",        bs, 0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_COPY, NULL, NULL);
            g_btnRestart  = CreateWindowW(L"BUTTON", L"RESTART SERVER",       bs, 0, 0, 0, 0, hwnd, (HMENU)IDC_BTN_RESTART, NULL, NULL);

            g_logEdit = CreateWindowExW(
                WS_EX_CLIENTEDGE, L"EDIT", L"",
                WS_CHILD | WS_VISIBLE | WS_VSCROLL | ES_MULTILINE | ES_AUTOVSCROLL | ES_READONLY,
                0, 0, 0, 0, hwnd, (HMENU)IDC_LOG_EDIT, NULL, NULL
            );
            SendMessageW(g_logEdit, WM_SETFONT, (WPARAM)g_fontMono, TRUE);

            layoutControls(hwnd);
            startServer();
            return 0;
        }

        case WM_SIZE:
            layoutControls(hwnd);
            InvalidateRect(hwnd, NULL, TRUE);
            return 0;

        case WM_GETMINMAXINFO: {
            MINMAXINFO *mm = (MINMAXINFO *)lParam;
            mm->ptMinTrackSize.x = 780;
            mm->ptMinTrackSize.y = 480;
            return 0;
        }

        case WM_PAINT: {
            PAINTSTRUCT ps;
            HDC hdc = BeginPaint(hwnd, &ps);
            RECT rc;
            GetClientRect(hwnd, &rc);

            // Background
            FillRect(hdc, &rc, g_brNight);

            // Top Slate Header Banner
            RECT hdr = { 0, 0, rc.right, 94 };
            HBRUSH brSlate = CreateSolidBrush(RGB(22, 32, 51));
            FillRect(hdc, &hdr, brSlate);
            DeleteObject(brSlate);

            // Gold accent line
            RECT line = { 0, 94, rc.right, 97 };
            HBRUSH brGold = CreateSolidBrush(RGB(255, 210, 63));
            FillRect(hdc, &line, brGold);
            DeleteObject(brGold);

            SetBkMode(hdc, TRANSPARENT);

            // Title
            HGDIOBJ oldF = SelectObject(hdc, g_fontTitle);
            SetTextColor(hdc, RGB(255, 210, 63));
            RECT rTitle = { 24, 14, 420, 48 };
            DrawTextW(hdc, L"TEE K.O. LAN — 150-PLAYER DOJO", -1, &rTitle, DT_LEFT | DT_VCENTER | DT_SINGLELINE);

            // Join URL line
            SelectObject(hdc, g_fontUi);
            SetTextColor(hdc, RGB(143, 248, 255));
            RECT rUrl = { 24, 54, rc.right - 340, 82 };
            DrawTextW(hdc, g_joinUrl, -1, &rUrl, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);

            // Status Pill (Right)
            HBRUSH brDot = CreateSolidBrush(g_statusColor);
            HGDIOBJ oldB = SelectObject(hdc, brDot);
            HPEN noPen = CreatePen(PS_NULL, 0, 0);
            HGDIOBJ oldP = SelectObject(hdc, noPen);
            Ellipse(hdc, rc.right - 328, 37, rc.right - 314, 51);
            SelectObject(hdc, oldB);
            SelectObject(hdc, oldP);
            DeleteObject(brDot);
            DeleteObject(noPen);

            SelectObject(hdc, g_fontBold);
            SetTextColor(hdc, g_statusColor);
            RECT rStat = { rc.right - 306, 26, rc.right - 166, 62 };
            DrawTextW(hdc, g_statusText, -1, &rStat, DT_LEFT | DT_VCENTER | DT_SINGLELINE);

            // Room Code Crimson Badge
            RECT rBadge = { rc.right - 158, 22, rc.right - 22, 68 };
            HBRUSH brCrim = CreateSolidBrush(RGB(243, 41, 56));
            HPEN pInk = CreatePen(PS_SOLID, 2, RGB(11, 18, 32));
            oldB = SelectObject(hdc, brCrim);
            oldP = SelectObject(hdc, pInk);
            RoundRect(hdc, rBadge.left, rBadge.top, rBadge.right, rBadge.bottom, 12, 12);
            SelectObject(hdc, oldB);
            SelectObject(hdc, oldP);
            DeleteObject(brCrim);
            DeleteObject(pInk);

            WCHAR roomTxt[48];
            _snwprintf(roomTxt, 48, L"ROOM %s", g_roomCode);
            SelectObject(hdc, g_fontRoom);
            SetTextColor(hdc, RGB(255, 255, 255));
            DrawTextW(hdc, roomTxt, -1, &rBadge, DT_CENTER | DT_VCENTER | DT_SINGLELINE);

            SelectObject(hdc, oldF);
            EndPaint(hwnd, &ps);
            return 0;
        }

        case WM_DRAWITEM:
            drawOwnerButton((LPDRAWITEMSTRUCT)lParam);
            return TRUE;

        case WM_CTLCOLORSTATIC:
        case WM_CTLCOLOREDIT: {
            HDC hdc = (HDC)wParam;
            SetTextColor(hdc, RGB(184, 255, 97));
            SetBkColor(hdc, RGB(8, 13, 24));
            return (LRESULT)g_brLog;
        }

        case WM_COMMAND: {
            int id = LOWORD(wParam);
            if (id == IDC_BTN_SCREEN) {
                WCHAR u[128];
                _snwprintf(u, 128, L"http://127.0.0.1:%d/screen", DEFAULT_PORT);
                ShellExecuteW(NULL, L"open", u, NULL, NULL, SW_SHOWNORMAL);
            } else if (id == IDC_BTN_HOST) {
                WCHAR u[128];
                _snwprintf(u, 128, L"http://127.0.0.1:%d/host", DEFAULT_PORT);
                ShellExecuteW(NULL, L"open", u, NULL, NULL, SW_SHOWNORMAL);
            } else if (id == IDC_BTN_PHONE) {
                WCHAR u[160];
                _snwprintf(u, 160, L"http://127.0.0.1:%d/play?room=%s", DEFAULT_PORT, g_roomCode);
                ShellExecuteW(NULL, L"open", u, NULL, NULL, SW_SHOWNORMAL);
            } else if (id == IDC_BTN_TUTORIAL) {
                openTutorial();
            } else if (id == IDC_BTN_MODE) {
                g_onlineMode = !g_onlineMode;
                SetWindowTextW(g_btnMode, g_onlineMode ? L"MODE: INTERNET TUNNEL" : L"MODE: OFFLINE LAN");
                startServer();
            } else if (id == IDC_BTN_COPY) {
                copyToClipboard(g_joinUrl);
                SetWindowTextW(g_btnCopy, L"COPIED URL!");
                SetTimer(hwnd, 1, 1500, NULL);
            } else if (id == IDC_BTN_RESTART) {
                startServer();
            }
            return 0;
        }

        case WM_TIMER:
            if (wParam == 1) {
                KillTimer(hwnd, 1);
                SetWindowTextW(g_btnCopy, L"COPY JOIN URL");
            }
            return 0;

        case WM_APP_LOG: {
            WCHAR *txt = (WCHAR *)lParam;
            if (txt) {
                appendLogW(txt);
                free(txt);
            }
            return 0;
        }

        case WM_APP_STATE:
            InvalidateRect(hwnd, NULL, TRUE);
            return 0;

        case WM_APP_EXITED:
            wcscpy(g_statusText, L"STOPPED");
            g_statusColor = RGB(243, 41, 56);
            appendLogW(L"\r\n[Launcher] Server process stopped.\r\n");
            InvalidateRect(hwnd, NULL, TRUE);
            return 0;

        case WM_DESTROY:
            g_isQuitting = TRUE;
            stopServer();
            if (g_tutorialProc) {
                TerminateProcess(g_tutorialProc, 0);
                CloseHandle(g_tutorialProc);
                g_tutorialProc = NULL;
            }
            if (g_job) {
                CloseHandle(g_job);
                g_job = NULL;
            }
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE hPrev, LPWSTR lpCmd, int nShow) {
    (void)hPrev;
    (void)lpCmd;
    resolveAppDir();

    // Job Object guarantees all child processes (node.exe, cloudflared.exe, tutorial) exit when app closes
    g_job = CreateJobObjectW(NULL, NULL);
    if (g_job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli;
        ZeroMemory(&jeli, sizeof(jeli));
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(g_job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
    }

    WNDCLASSEXW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(1));
    wc.hIconSm = LoadIconW(hInst, MAKEINTRESOURCEW(1));
    wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(11, 18, 32));
    wc.lpszClassName = L"TeeKOLANLauncherClass";
    RegisterClassExW(&wc);

    int winW = 920, winH = 620;
    int sx = (GetSystemMetrics(SM_CXSCREEN) - winW) / 2;
    int sy = (GetSystemMetrics(SM_CYSCREEN) - winH) / 2;

    HWND hwnd = CreateWindowExW(
        0, wc.lpszClassName, L"Tee K.O. LAN — Dojo Control Panel",
        WS_OVERLAPPEDWINDOW,
        sx, sy, winW, winH,
        NULL, NULL, hInst, NULL
    );
    ShowWindow(hwnd, nShow);
    UpdateWindow(hwnd);

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return (int)msg.wParam;
}
