using System.Windows;

namespace AppName;

/// <summary>The main window.</summary>
public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        Title = $"AppName {App.Version}";
    }
}
