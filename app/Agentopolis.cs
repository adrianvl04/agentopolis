// Agentopolis: ventana de la aplicación (WinForms + WebView2).
// Muestra office/public desde disco y pasa mensajes entre la página y office/backend.js.
// No abre ningún puerto. Se compila con el csc.exe de Windows (C# 5): ver scripts/install-app.js.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Agentopolis")]
[assembly: AssemblyProduct("Agentopolis")]

static class Program
{
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr handle, int command);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    const int Restore = 9;

    [STAThread]
    static void Main()
    {
        bool first;
        // AGENTOPOLIS_PIPE permite una segunda copia aislada para pruebas
        string suffix = Env("AGENTOPOLIS_PIPE") ?? "app";
        using (new Mutex(true, "Local\\Agentopolis-" + suffix, out first))
        {
            if (!first) { FocusRunning(); return; }
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new OfficeWindow());
        }
    }

    // una variable vacía cuenta como no definida, igual que en office/paths.js
    internal static string Env(string name)
    {
        string value = Environment.GetEnvironmentVariable(name);
        return string.IsNullOrEmpty(value) ? null : value;
    }

    // restaura la ventana si está minimizada (conservando si estaba maximizada) y la trae delante
    internal static void BringToFront(IntPtr handle)
    {
        if (IsIconic(handle)) ShowWindow(handle, Restore);
        SetForegroundWindow(handle);
    }

    static void FocusRunning()
    {
        int own = Process.GetCurrentProcess().Id;
        foreach (Process p in Process.GetProcessesByName("Agentopolis"))
        {
            if (p.Id == own || p.MainWindowHandle == IntPtr.Zero) continue;
            BringToFront(p.MainWindowHandle);
            return;
        }
    }
}

class OfficeWindow : Form
{
    // dominio reservado (RFC 2606): no existe en internet, WebView2 lo sirve desde disco
    const string HostName = "agentopolis.example";
    const string Origin = "https://" + HostName + "/";
    const int ExitWaitMs = 4000;
    const int QuitReplyMs = 4000;
    const int MaxLogBytes = 1024 * 1024;

    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly string data;
    readonly WebView2 web = new WebView2();
    readonly object logLock = new object();
    Process backend;
    StreamWriter toBackend;
    readonly System.Windows.Forms.Timer quitTimer = new System.Windows.Forms.Timer();
    bool closing;
    bool quitAllowed;

    public OfficeWindow()
    {
        data = Program.Env("AGENTOPOLIS_HOME")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude", "agentopolis");
        Directory.CreateDirectory(data);
        Text = "Agentopolis";
        BackColor = Color.FromArgb(11, 11, 15);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        MinimumSize = new Size(900, 560);
        Size = new Size(1280, 800);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = BackColor;
        Controls.Add(web);
        Load += OnLoad;
        Resize += OnResized;
        FormClosing += OnClosing;
        quitTimer.Interval = QuitReplyMs;
        quitTimer.Tick += (o, e) => Quit(); // el proceso de fondo no responde
    }

    async void OnLoad(object sender, EventArgs e)
    {
        try
        {
            StartBackend();
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(data, "webview"));
            await web.EnsureCoreWebView2Async(env);
            Configure(web.CoreWebView2);
            web.CoreWebView2.Navigate(Origin + "index.html");
        }
        catch (Exception ex)
        {
            Log(ex.ToString());
            MessageBox.Show(this, "No se ha podido abrir la oficina.\n\n" + ex.Message, "Agentopolis", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    void Configure(CoreWebView2 core)
    {
        core.SetVirtualHostNameToFolderMapping(HostName, Path.Combine(root, "office", "public"), CoreWebView2HostResourceAccessKind.Deny);
        CoreWebView2Settings s = core.Settings;
        s.AreDevToolsEnabled = false;
        s.AreDefaultContextMenusEnabled = false;
        s.AreBrowserAcceleratorKeysEnabled = false; // Ctrl+R, Ctrl+F... son de la terminal
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        // la ventana no sale nunca de la oficina
        core.NavigationStarting += (o, e) => { if (!e.Uri.StartsWith(Origin, StringComparison.Ordinal)) e.Cancel = true; };
        core.NewWindowRequested += (o, e) => { e.Handled = true; };
        core.WebMessageReceived += OnPageMessage;
        core.DocumentTitleChanged += (o, e) => { Text = core.DocumentTitle; }; // lleva el nombre de la oficina
        core.ProcessFailed += (o, e) => { Log("WebView2: " + e.ProcessFailedKind); if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload(); };
    }

    // ---------- página -> aplicación ----------
    void OnPageMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin, StringComparison.Ordinal)) return;
        string msg;
        try { msg = e.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
        if (msg == "host:quit") BeginInvoke(new Action(Quit));
        else if (msg == "host:pickFolder") BeginInvoke(new Action(() => PickFolder("addProject", "Elige la carpeta del proyecto")));
        else if (msg == "host:pickQueueFolder") BeginInvoke(new Action(() => PickFolder("queue:folder", "Elige dónde se crean los proyectos nuevos")));
        else if (msg.StartsWith("host:open:", StringComparison.Ordinal)) OpenLink(msg.Substring(10));
        else if (!msg.StartsWith("host:", StringComparison.Ordinal)) Send(msg);
    }

    void PickFolder(string type, string description)
    {
        using (FolderBrowserDialog dialog = new FolderBrowserDialog())
        {
            dialog.Description = description;
            if (dialog.ShowDialog(this) == DialogResult.OK)
                Send("{\"type\":" + Quote(type) + ",\"path\":" + Quote(dialog.SelectedPath) + "}");
        }
    }

    static void OpenLink(string url)
    {
        Uri uri;
        bool ok = Uri.TryCreate(url, UriKind.Absolute, out uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp);
        if (!ok) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { /* no hay navegador por defecto */ }
    }

    static string Quote(string s)
    {
        StringBuilder b = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c < ' ') b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }

    // ---------- proceso de fondo ----------
    void StartBackend()
    {
        string node = File.ReadAllText(Path.Combine(root, "node-path.txt"), Encoding.UTF8).Trim();
        if (!File.Exists(node)) throw new FileNotFoundException("No encuentro Node.js en " + node + ". Vuelve a ejecutar scripts/install-app.js.");
        ProcessStartInfo info = new ProcessStartInfo(node, "\"" + Path.Combine(root, "office", "backend.js") + "\"");
        info.WorkingDirectory = root;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        info.StandardOutputEncoding = Encoding.UTF8;
        info.StandardErrorEncoding = Encoding.UTF8;
        backend = new Process();
        backend.StartInfo = info;
        backend.EnableRaisingEvents = true;
        backend.OutputDataReceived += (o, e) => { if (e.Data != null) OnUi(() => FromBackend(e.Data)); };
        backend.ErrorDataReceived += (o, e) => { if (e.Data != null) Log(e.Data); };
        backend.Exited += (o, e) => OnUi(() => ToPage("{\"type\":\"dead\"}"));
        backend.Start();
        toBackend = new StreamWriter(backend.StandardInput.BaseStream, new UTF8Encoding(false));
        toBackend.AutoFlush = true;
        backend.BeginOutputReadLine();
        backend.BeginErrorReadLine();
    }

    void Send(string line)
    {
        if (toBackend == null || line.IndexOfAny(new[] { '\r', '\n' }) >= 0) return;
        try { toBackend.WriteLine(line); } catch (IOException ex) { Log("Sin conexión con el proceso de fondo: " + ex.Message); }
    }

    void FromBackend(string line)
    {
        if (line == "host:quit") Quit();
        else if (line.StartsWith("host:icon:", StringComparison.Ordinal)) UseIcon(line.Substring(10));
        else if (line == "host:asked")
        {
            quitTimer.Stop(); // la página está preguntando al usuario: que se vea
            Program.BringToFront(Handle);
        }
        else ToPage(line);
    }

    // el logo de la oficina; vacío, el icono neutro del programa
    void UseIcon(string name)
    {
        try { Icon = name == "" ? Icon.ExtractAssociatedIcon(Application.ExecutablePath) : new Icon(Path.Combine(data, name), 256, 256); }
        catch (Exception ex) { Log("No se puede usar el icono " + name + ": " + ex.Message); } // se queda el que hay
    }

    void Quit()
    {
        quitTimer.Stop();
        quitAllowed = true;
        Close();
    }

    void ToPage(string json)
    {
        if (!closing && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsString(json);
    }

    void OnUi(Action action)
    {
        if (closing || !IsHandleCreated) return;
        try { BeginInvoke(action); } catch (InvalidOperationException) { /* la ventana se está cerrando */ }
    }

    void Log(string text)
    {
        string file = Path.Combine(data, "app.log");
        lock (logLock)
        {
            try
            {
                if (File.Exists(file) && new FileInfo(file).Length > MaxLogBytes) File.Delete(file);
                File.AppendAllText(file, DateTime.Now.ToString("s") + " " + text + Environment.NewLine);
            }
            catch (IOException) { /* sin registro: la aplicación sigue */ }
        }
    }

    // ---------- ventana ----------
    void OnResized(object sender, EventArgs e)
    {
        bool hidden = WindowState == FormWindowState.Minimized;
        if (web.Visible == !hidden) return;
        web.Visible = !hidden; // minimizada: la página se entera y deja de dibujar
        if (web.CoreWebView2 != null)
            web.CoreWebView2.MemoryUsageTargetLevel = hidden ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal;
    }

    void OnClosing(object sender, FormClosingEventArgs e)
    {
        // antes de cerrar se pregunta si hay trabajo en marcha, salvo que Windows se esté apagando
        bool ask = !quitAllowed && e.CloseReason != CloseReason.WindowsShutDown && toBackend != null && !backend.HasExited;
        if (ask)
        {
            e.Cancel = true;
            quitTimer.Start();
            Send("{\"type\":\"quit\"}");
            return;
        }
        closing = true;
        if (backend == null) return;
        Hide();
        try
        {
            StreamWriter pipe = toBackend;
            toBackend = null;
            if (pipe != null) pipe.Close(); // el proceso de fondo cierra sus terminales y sale
            if (!backend.WaitForExit(ExitWaitMs)) backend.Kill();
        }
        catch (IOException) { /* ya había terminado */ }
        catch (InvalidOperationException) { /* ya había terminado */ }
    }
}
