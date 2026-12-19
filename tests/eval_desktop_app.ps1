# D76: a real window for tests/eval_desktop.py. It never takes the focus, and writes its true
# state to -Out after every change, so a task is judged by the app, not by what Jimmy says.
param([string]$Out, [string]$Title = "Harbor Settings")
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
[xml]$x = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
 Title="$Title" Width="760" Height="560" ShowActivated="False" WindowStartupLocation="Manual" Left="40" Top="40">
 <DockPanel>
  <StatusBar DockPanel.Dock="Bottom"><TextBlock x:Name="status" Text="Ready"/></StatusBar>
  <TabControl x:Name="tabs">
   <TabItem Header="General"><StackPanel Margin="14">
     <TextBlock Text="Display name"/><TextBox x:Name="name" AutomationProperties.Name="Display name" Text="Guest"/>
     <TextBlock Text="Language"/><ComboBox x:Name="lang" AutomationProperties.Name="Language" SelectedIndex="0">
       <ComboBoxItem Content="English"/><ComboBoxItem Content="Hindi"/><ComboBoxItem Content="French"/><ComboBoxItem Content="German"/><ComboBoxItem Content="Spanish"/></ComboBox>
     <CheckBox x:Name="dark" Content="Dark mode" Margin="0,10"/><CheckBox x:Name="startup" Content="Open at startup" IsChecked="True"/>
   </StackPanel></TabItem>
   <TabItem Header="Sound"><StackPanel Margin="14">
     <TextBlock Text="Volume"/><Slider x:Name="vol" AutomationProperties.Name="Volume" Minimum="0" Maximum="100" Value="20"/>
     <TextBlock Text="Output device"/><ComboBox x:Name="dev" AutomationProperties.Name="Output device" SelectedIndex="0">
       <ComboBoxItem Content="Speakers"/><ComboBoxItem Content="Headphones"/><ComboBoxItem Content="HDMI monitor"/></ComboBox>
     <CheckBox x:Name="mute" Content="Mute notifications" Margin="0,10"/>
   </StackPanel></TabItem>
   <TabItem Header="Account"><StackPanel Margin="14">
     <TextBlock Text="Plan: Harbor Plus"/><TextBlock x:Name="bal" Text="Balance due: 42.50 EUR on 3 January"/>
     <CheckBox x:Name="agree" Content="I accept the terms" Margin="0,10"/>
     <Button x:Name="activate" Content="Activate" IsEnabled="False" Width="140"/>
     <Button x:Name="load" Content="Load usage" Width="140" Margin="0,10"/><TextBlock x:Name="usage" Text=""/>
   </StackPanel></TabItem>
   <TabItem Header="Cities"><ListBox x:Name="cities" AutomationProperties.Name="Cities" Margin="14"/></TabItem>
   <TabItem Header="Notes"><DockPanel Margin="14"><Button x:Name="save" DockPanel.Dock="Bottom" Content="Save note" Width="140" Margin="0,8"/>
     <TextBox x:Name="note" AutomationProperties.Name="Note" AcceptsReturn="True" Text="Buy milk"/></DockPanel></TabItem>
  </TabControl>
 </DockPanel>
</Window>
"@
$w = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $x))
$c = @{}; foreach ($n in "status","tabs","name","lang","dark","startup","vol","dev","mute","agree","activate","load","usage","cities","save","note") { $c[$n] = $w.FindName($n) }
$script:saved = ""; $script:active = $false; $script:presses = 0
1..60 | ForEach-Object { [void]$c.cities.Items.Add(("Town {0:00}" -f $_)) }; [void]$c.cities.Items.Add("Zanzibar")
function Put { @{ name=$c.name.Text; lang=$c.lang.Text; dark=[bool]$c.dark.IsChecked; startup=[bool]$c.startup.IsChecked; vol=[math]::Round($c.vol.Value)
  dev=$c.dev.Text; mute=[bool]$c.mute.IsChecked; agree=[bool]$c.agree.IsChecked; active=$script:active; usage=$c.usage.Text; city="$($c.cities.SelectedItem)"
  tab="$($c.tabs.SelectedItem.Header)"; saved=$script:saved; presses=$script:presses } | ConvertTo-Json -Compress | ForEach-Object { [IO.File]::WriteAllText($Out, $_) } }
$c.agree.Add_Checked({ $c.activate.IsEnabled = $true }); $c.agree.Add_Unchecked({ $c.activate.IsEnabled = $false })
$c.activate.Add_Click({ $script:active = $true; $script:presses++; $c.status.Text = "Plan activated" })
$c.save.Add_Click({ $script:saved = $c.note.Text; $c.status.Text = "Note saved" })
$t = New-Object Windows.Threading.DispatcherTimer; $t.Interval = [TimeSpan]::FromSeconds(3)
$t.Add_Tick({ $t.Stop(); $c.usage.Text = "Usage: 318 GB of 500 GB" })
$c.load.Add_Click({ $c.status.Text = "Loading..."; $t.Start() })
$p = New-Object Windows.Threading.DispatcherTimer; $p.Interval = [TimeSpan]::FromMilliseconds(150); $p.Add_Tick({ Put }); $p.Start()
[void]$w.ShowDialog()
