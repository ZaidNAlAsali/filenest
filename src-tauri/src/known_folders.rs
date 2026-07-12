use crate::model::KnownFolder;

pub fn discover_known_folders() -> Vec<KnownFolder> {
    [
        ("downloads", "Downloads", dirs::download_dir()),
        ("desktop", "Desktop", dirs::desktop_dir()),
        ("documents", "Documents", dirs::document_dir()),
    ]
    .into_iter()
    .filter_map(|(id, label, path)| {
        path.map(|path| KnownFolder {
            id: id.to_string(),
            label: label.to_string(),
            available: path.is_dir(),
            path,
        })
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_folder_ids_are_stable_and_unique() {
        let folders = discover_known_folders();
        let mut ids = folders
            .iter()
            .map(|folder| folder.id.as_str())
            .collect::<Vec<_>>();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), folders.len());
        assert!(
            folders
                .iter()
                .all(|folder| !folder.path.as_os_str().is_empty())
        );
    }
}
