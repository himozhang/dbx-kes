module github.com/t8y2/dbx/agents/drivers/kingbase-go

go 1.20

require (
	gitea.com/kingbase/gokb v0.0.0-20201021123113-29bd62a876c3
	github.com/pkg/sftp v1.13.6
	golang.org/x/crypto v0.17.0
)

require (
	github.com/emmansun/gmsm v0.29.8 // indirect
	github.com/kr/fs v0.1.0 // indirect
	golang.org/x/sys v0.30.0 // indirect
)

replace gitea.com/kingbase/gokb => ./third_party/gokb
