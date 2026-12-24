# EdOS coding server installer (SRV-01)

Turns a blank server into the machine where EduOS is coded and tested. **Made-up data only**: never copy district
data, backups or production credentials to it. Design: [`SRV-01`](../../docs/SRV-01-CODING-SERVER-DESIGN.md).

## Make the USB stick

1. On Linux with `curl`, `xorriso` and about 9 GB free: `./build-iso.sh EdOS-Server-amd64.iso`
2. Write the ISO to a USB stick of 8 GB or more with Rufus (choose **DD image** if asked) or balenaEtcher.
   This erases the stick.

## Install

**Installing erases the disk you choose, for good.** Copy off anything you need first, such as old camera
recordings.

1. Plug in a wired network cable with internet access, a screen, a keyboard and the USB stick.
2. Boot from the stick (Dell PowerEdge: **F11** at startup, then pick the USB device; UEFI mode if offered).
3. Answer the screens:
   - **Disk:** check the size and name before you go on. Clear **Set up this disk as an LVM group**: with it on,
     Ubuntu uses only 100 GB of a large disk.
   - **SSH:** import your key from GitHub and leave password sign-in off. Without a key you can sign in only at the
     server's own screen and keyboard.
   - **Confirm destructive action** comes last. Nothing is erased until you choose **Continue** there.
4. Remove the stick when it restarts. The tools then install by themselves; allow an hour on a slow connection.
   Watch with `journalctl -fu edos-setup`. It ends with `EdOS setup: finished`.

If it stops with an error, fix the cause (usually the network) and run `sudo /opt/edos/setup.sh`. It is safe to
run again. Run it again too if you add your SSH key later: that is what turns password sign-in off for good.

## After installing

| Task | Command |
|---|---|
| Sign in to GitHub, for this repository only | `gh auth login` with a fine-grained token |
| Sign in to Claude Code | `claude` |
| Accept Google's Android licences, needed for Android builds | `/opt/android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses` |
| Open the dashboard | `ssh -L 9090:127.0.0.1:9090 you@server`, then <https://localhost:9090> |
| Update Claude Code | `sudo npm install --global @anthropic-ai/claude-code` |

Only SSH is reachable from the network. The admin user can run Docker, which amounts to full control of the machine.
Ubuntu installs its own security updates. Node, Flutter and the Android tools change only when you change them.

## Dell PowerEdge R520

- **RAID:** if the server has a PERC H310 or H710 card, create the virtual disk first (**Ctrl+R** at startup); Ubuntu
  then sees one disk. The PERC S110 is software RAID without Linux support: set SATA to AHCI instead and use the
  installer's own RAID.
- **iDRAC7:** installing over the network needs its Enterprise licence. It is old software, so keep it on a private
  network. USB is simpler.
