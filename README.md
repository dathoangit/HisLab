# his-lab

Workspace cá nhân (readonly) để hỏi HIS qua **Cursor Remote SSH + MCP**, hoặc qua bàn kịch bản trên trình duyệt.  
Kết quả `.xlsx` tải thẳng từ trình duyệt và đồng thời nằm trong `exports/`.

> Chỉ SELECT/WITH. Không ghi HIS. Giao diện bắt token. Mặc định có thể bind LAN (`0.0.0.0`) — không mở cổng ra internet.

## Mở project

1. Cursor → **Remote-SSH** vào server này.
2. **File → Open Folder** → `/var/www/his-lab`.
3. Đảm bảo file `.env` đã có (đã tạo sẵn trên server, `chmod 600`, không commit).

## Bàn kịch bản

Chạy nền bằng systemd (unit gốc: `deploy/his-lab-ui.service`):

```bash
sudo cp /var/www/his-lab/deploy/his-lab-ui.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now his-lab-ui.service
```

Kiểm tra: `systemctl status his-lab-ui` · restart: `sudo systemctl restart his-lab-ui`.

1. Trong LAN: mở `http://192.168.110.210:8787` (hoặc `http://192.168.110.47:8787`). Forward cổng `8787` rồi mở `http://127.0.0.1:8787` nếu cần.
2. Token là `HIS_LAB_UI_TOKEN` trong `.env` trên server.
3. `HIS_LAB_UI_HOST=0.0.0.0` để máy khác trong LAN vào được; đặt lại `127.0.0.1` nếu chỉ dùng trên server. Sau khi đổi `.env`: `sudo systemctl restart his-lab-ui`.
4. Trên web **không tạo/sửa** kịch bản — chỉ chọn, điền tham số, **Chạy** / **Tải xlsx**.
5. Mục **Tệp xuất** liệt kê mọi file trong `exports/` để tải lại.
6. Thử tay khi service đang tắt: `yarn ui` (cần giữ terminal mở).

Agent thêm kịch bản bằng cách ghi `queries/scenarios.json` (UI đọc file này). SQL dùng placeholder `{{ten}}`; khai báo cùng tên trong `params`. Server đổi thành `$1`, `$2` — không nối chuỗi vào SQL.

`params[].type`: `text` | `number` | `date` | `contract`. `date` dạng `YYYY-MM-DD`. `contract` chọn từ danh sách tìm theo tên. Tham số không bắt buộc để trống → `NULL`.

API, cùng token qua cookie sau `POST /api/session`:

| Method | Path | Việc làm |
|--------|------|----------|
| GET | `/api/scenarios` | Danh sách kịch bản (chỉ đọc) |
| GET | `/api/contracts?q=` | Tìm hợp đồng theo tên |
| POST | `/api/scenarios/:id/count` | Đếm tổng dòng theo `values` (nhanh) |
| POST | `/api/scenarios/:id/run` | Chạy SQL đã lưu + `values`, trả JSON (≤100 dòng trên UI) |
| POST | `/api/scenarios/:id/xlsx` | Chạy SQL đã lưu + `values`, trả `.xlsx` |
| GET | `/api/exports` | Danh sách file trong `exports/` |
| GET | `/api/exports/:fileName` | Tải một file |

## Bật MCP

Project đã có cấu hình tại `.cursor/mcp.json` (command: `yarn mcp`).

1. Chạy một lần: `yarn install`
2. Cursor Settings → **MCP** → xác nhận server `his-lab` đang enabled / connected.
3. Nếu chưa thấy: reload window (`Developer: Reload Window`) sau khi mở đúng folder `/var/www/his-lab`.
4. Kiểm tra nhanh ngoài MCP: `yarn smoke`

Tools:

| Tool | Việc làm |
|------|----------|
| `his_query` | SELECT/WITH, LIMIT mặc định 500 (max 5000), timeout 15s |
| `his_list_tables` | Liệt kê bảng/view trong `HIS_PGSCHEMA` |
| `his_describe_table` | Mô tả cột một bảng |
| `his_export_csv` | SELECT → `exports/<YYYYMMDD-HHMMSS>_<slug>.csv` |
| `his_export_xlsx` | SELECT → file Excel `.xlsx` tương tự |
| `his_export_json` | SELECT → file JSON tương tự |

Mỗi lần export, tool trả **`absolutePath`**, **`fileName`**, **`rowCount`**, **`bytes`**.

## Tải file về máy local

Sau khi agent gọi `his_export_xlsx` / `his_export_csv` / `his_export_json`:

1. Mở UI → **Tệp xuất** → **Làm mới** → **Tải** đúng `fileName` trong response.
2. Hoặc Explorer trong Cursor → `exports/` → Download.
3. Hoặc `scp user@SERVER:/var/www/his-lab/exports/TEN_FILE.csv .`

## Prompt mẫu

**1. Liệt kê bảng**

> Dùng MCP `his_list_tables`. Cho tôi 10 bảng tên bắt đầu bằng `his_patient`. Không export.

**2. Export CSV nhỏ rồi báo path để Download**

> Dùng `his_export_csv` với slug `patienthistory-cols-sample`, SQL:  
> `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'adempiere' AND table_name = 'his_patienthistory' ORDER BY ordinal_position LIMIT 30`  
> Trả lại absolutePath + fileName để tôi Download về máy.

## Catalog tổ chức DB (tra cứu nhanh)

Đã dump metadata từ HIS secondary (schema-only, không lấy dòng bệnh nhân):

- **`notes/catalog/README.md`** — overview, prefix, bảng lớn nhất, cách core-backup backup
- `notes/catalog/tables.json` — 1210 base tables + size/≈rows
- `notes/catalog/columns-by-table.json` — toàn bộ cột theo bảng (~19MB)
- `notes/catalog/indexes.json` — định nghĩa index

Cập nhật lại: `yarn catalog`

Tham chiếu thêm: `/var/www/core-backup-worker-BE/docs/backup-databases.md`, `docs/his-database.md`.

## CodeGraph

Đã `codegraph init` tại `/var/www/his-lab` (và BE core-backup). Agent dùng `codegraph_explore` với `projectPath` tương ứng.

## Cấu trúc

```
/var/www/his-lab/
  README.md
  .env.example
  .env                 # secrets — không commit
  .gitignore
  package.json
  .cursor/mcp.json
  src/mcp/             # MCP stdio server
  queries/             # SQL mẫu
  exports/             # CSV/JSON (gitignore data)
  notes/catalog/       # snapshot tổ chức schema HIS
```

## Env HIS secondary

Giống MedLable (secondary readonly):

- `HIS_PGHOST=172.16.16.23`
- `HIS_PGPORT=5432`
- `HIS_PGDATABASE=produce`
- `HIS_PGUSER=his_stpaul`
- `HIS_PGSCHEMA=adempiere`

Password lấy từ `/var/www/MedLable/.env` (`PGPASSWORD`) bằng Node — không `source` bash.
