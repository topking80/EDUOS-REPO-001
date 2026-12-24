# EdOS coding server installer (SRV-01)

Turns a blank server into the machine where EduOS is coded and tested. **Made-up data only**: never copy district
data, backups or production credentials to it. Design: [`SRV-01`](../../docs/SRV-01-CODING-SERVER-DESIGN.md).

## Make the USB stick

1. Get the ISO (about 4 GB), either way:
   - **Download:** on GitHub, open **Actions > coding-server-iso > Run workflow**. When it finishes, open the run,
     download **EdOS-Server-installer** and unzip it. The download is kept for 7 days.
   - **Build it yourself:** on Linux with `curl`, `xorriso` and about 9 GB free, run `./build-iso.sh EdOS-Server-amd64.iso`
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

## The Dell (PowerEdge, one Xeon E5-2407, 6 GB, PERC H710 Mini)

- **RAID:** the existing RAID 5 array appears to Ubuntu as one disk of about 4,655 GB. You can keep it; there is no need
  to rebuild it. It survives one failed drive and is not a backup.
- **Boot in UEFI mode.** It is the dependable way to start from a disk larger than 2 TB.
- **Look before you erase.** The start menu still lists a Windows boot entry, so the array may hold an old system or
  recordings.
- **Memory:** 6 GB runs one task at a time. Build Android packages on GitHub instead; that build alone asks for 4 GB.
  Before buying memory, check the exact model on Dell's site with the service tag: the inspected module's part number
  is an unbuffered type, which can't be mixed with registered modules.
- **iDRAC:** update its firmware before use, and only ever connect its port to a private network.
