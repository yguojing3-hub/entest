# 部署到服务器（公网 / 校园网）

本地双击 `启动考试系统.bat` 只适合「老师电脑 + 同一 Wi-Fi」。如果学生不在同一网络，或者要长期挂着，
就把这套程序放到一台**服务器**上。下面三种方式任选其一。

---

## 方案 A：Linux 云服务器（推荐，最稳）

以 **Ubuntu 22.04** 为例（阿里云 / 腾讯云 / 华为云的轻量应用服务器都行，1 核 1G 足够）。

### 1. 开放端口

在云控制台的「防火墙 / 安全组」里放行 **22、80、443**（国内服务器用 80 端口绑域名需要备案，
没有备案就用 `8080`，直接用 `http://服务器公网IP:8080/` 访问）。

### 2. 安装 Node.js

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v      # 应显示 v20.x
```

### 3. 上传项目

把整个「四六级词汇考试系统」文件夹传到服务器，例如用 WinSCP，或命令行：

```bash
# 在你自己的电脑上执行（把 IP 换成你的服务器）
scp -r "四六级词汇考试系统" root@1.2.3.4:/opt/cet-exam
```

服务器上确认：

```bash
ls /opt/cet-exam        # 应该看到 server.js、index.html、admin.html、assets
```

### 4. 注册成系统服务（开机自启、崩溃自动重启）

```bash
sudo cp /opt/cet-exam/deploy/cet-exam.service /etc/systemd/system/
sudo nano /etc/systemd/system/cet-exam.service   # 改里面的 ADMIN_PASSWORD
sudo chown -R www-data:www-data /opt/cet-exam
sudo systemctl daemon-reload
sudo systemctl enable --now cet-exam
sudo systemctl status cet-exam                   # 看到 active (running) 即成功
```

此时访问 `http://服务器IP:8080/` 应该能看到学生端。

### 5. 绑定域名 + HTTPS（可选，但建议）

```bash
sudo apt install -y nginx
sudo cp /opt/cet-exam/deploy/nginx.conf /etc/nginx/sites-available/cet-exam
sudo ln -s /etc/nginx/sites-available/cet-exam /etc/nginx/sites-enabled/
sudo nano /etc/nginx/sites-available/cet-exam    # 把 server_name 改成你的域名
sudo nginx -t && sudo systemctl reload nginx

# 免费证书
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d exam.example.com
```

之后学生访问 `https://exam.example.com/` 即可，手机用流量也能答题。

### 6. 日常维护

| 操作 | 命令 |
| --- | --- |
| 看日志 | `sudo journalctl -u cet-exam -f` |
| 重启 | `sudo systemctl restart cet-exam` |
| 停止 | `sudo systemctl stop cet-exam` |
| 备份成绩 | `cp /opt/cet-exam/data/results.json ~/results-$(date +%F).json` |
| 更新代码 | 覆盖文件后 `sudo systemctl restart cet-exam` |

---

## 方案 B：Docker（最省事）

服务器装了 Docker 的话，在项目目录里：

```bash
cd 四六级词汇考试系统
docker compose up -d --build
```

默认映射到 80 端口，改密码编辑 `docker-compose.yml` 里的 `ADMIN_PASSWORD` 后
`docker compose up -d` 重启即可。成绩数据在 `./data` 目录，删容器不会丢。

等价的手动命令：

```bash
docker build -t cet-exam .
docker run -d --name cet-exam -p 80:8080 \
  -e ADMIN_PASSWORD=换成你的密码 \
  -v $(pwd)/data:/app/data \
  --restart unless-stopped cet-exam
```

---

## 方案 C：Windows Server / 另一台 Windows 电脑

1. 安装 Node.js（https://nodejs.org，LTS 版）。
2. 把文件夹放到 `D:\cet-exam`。
3. 用 [NSSM](https://nssm.cc/) 注册成服务（开机自启）：

```cmd
nssm install CetExam "C:\Program Files\nodejs\node.exe" "D:\cet-exam\server.js"
nssm set CetExam AppDirectory D:\cet-exam
nssm set CetExam AppEnvironmentExtra ADMIN_PASSWORD=你的密码 PORT=8080
nssm start CetExam
```

或者简单点：把 `启动考试系统.bat` 的快捷方式放进「启动」文件夹，登录后自动运行。

4. Windows 防火墙放行 8080（或 80）入站。

---

## 公网部署注意事项

1. **一定要改密码**：`ADMIN_PASSWORD` 别用默认的 `admin123`，否则谁都能看成绩。
2. 建议走 HTTPS（方案 A 第 5 步），否则密码是明文传输。
3. 这套程序是课堂测验工具，**没有账号体系**，拿到后台密码就能看全班成绩，别把后台地址发到群里。
4. `data/results.json` 是唯一的数据文件，定期备份；Docker 部署时务必挂载 `./data`。
5. 学生端只需要一个网址，不需要装任何软件；并发几十人完全够用（单进程 Node 即可）。
